import { SlackApiError, slackClient, verifySignature } from './slack.js';

type Destination = { channel: string; thread?: string };
type Publish = (destination: Destination, text: string, image?: string) => Promise<void>;

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z][A-Z0-9]+$/.test(value);
const validTs = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+\.\d{6}$/.test(value);
const ids = (value = '') => new Set(value.split(',').map(id => id.trim()).filter(Boolean));
const reply = (text: string) => Response.json({ response_type: 'ephemeral', text });

function modal(destination: Destination, initialText: string) {
  return {
    type: 'modal',
    callback_id: 'anonymous_post',
    private_metadata: JSON.stringify(destination),
    title: { type: 'plain_text', text: destination.thread ? '匿名返信' : '匿名投稿' },
    submit: { type: 'plain_text', text: '送信' },
    blocks: [
      {
        type: 'input', block_id: 'body', optional: true,
        label: { type: 'plain_text', text: '本文' },
        element: {
          type: 'plain_text_input', action_id: 'text', multiline: true,
          max_length: 2000, initial_value: initialText || undefined
        },
      },
      {
        type: 'input', block_id: 'image', optional: true,
        label: { type: 'plain_text', text: '画像（任意）' },
        hint: { type: 'plain_text', text: 'JPEG / PNG 1枚、8 MBまで。画像に写る個人情報に注意してください。' },
        element: { type: 'file_input', action_id: 'file', filetypes: ['jpg', 'jpeg', 'png'], max_files: 1 },
      },
    ],
  };
}

type OpenForm = {
  kind: 'open_form';
  source: 'command' | 'shortcut';
  trigger: unknown;
  initialText?: unknown;
};

type SubmitForm = {
  kind: 'submit_form';
  body: unknown;
  fileList: unknown;
};

type SlackAction = (OpenForm | SubmitForm) & { destination: Destination; user: string };

function parseSlackAction(raw: Uint8Array, teamId: string, appId: string): SlackAction | Response {
  const form = new URLSearchParams(new TextDecoder().decode(raw));
  const encoded = form.get('payload');
  const isCommand = encoded === null;

  try {
    const payload = isCommand ? Object.fromEntries(form) : JSON.parse(encoded);
    const isShortcut = !isCommand && payload.type === 'message_action';
    // Message shortcuts can omit api_app_id. The signing secret is app-specific.
    const appMatches = payload.api_app_id === appId || (isShortcut && payload.api_app_id === undefined);
    if ((isCommand ? payload.team_id : payload.team?.id) !== teamId || !appMatches) {
      return new Response(null, { status: 403 });
    }

    const user = isCommand ? payload.user_id : payload.user?.id;
    let destination: Destination;
    let action: OpenForm | SubmitForm;

    if (isCommand && payload.command === '/ano') {
      destination = { channel: payload.channel_id };
      action = { kind: 'open_form', source: 'command', trigger: payload.trigger_id, initialText: payload.text };
    } else if (isShortcut && payload.callback_id === 'anonymous_reply') {
      const thread = payload.message?.thread_ts ?? payload.message?.ts;
      if (!validTs(thread)) return new Response(null, { status: 400 });
      destination = { channel: payload.channel?.id, thread };
      action = { kind: 'open_form', source: 'shortcut', trigger: payload.trigger_id };
    } else if (!isCommand && payload.type === 'view_submission' &&
      payload.view?.callback_id === 'anonymous_post') {
      destination = JSON.parse(payload.view.private_metadata);
      action = {
        kind: 'submit_form',
        body: payload.view.state?.values?.body?.text?.value,
        fileList: payload.view.state?.values?.image?.file?.files,
      };
    } else {
      return new Response(null, { status: 400 });
    }

    if (!validId(user) || !validId(destination.channel) ||
      (destination.thread !== undefined && !validTs(destination.thread))) {
      return new Response(null, { status: 400 });
    }
    return { ...action, destination, user };
  } catch {
    return new Response(null, { status: 400 });
  }
}

function formError(block: string, message: string) {
  return Response.json({ response_action: 'errors', errors: { [block]: message } });
}

async function openPostForm(
  action: OpenForm & { destination: Destination },
  slack: ReturnType<typeof slackClient>,
  received: number,
): Promise<Response> {
  const { trigger, initialText, destination } = action;
  if (typeof trigger !== 'string' || !trigger) return new Response(null, { status: 400 });

  // The trigger expires in three seconds. Start the API call immediately and bound the ACK wait.
  try {
    await slack('views.open', {
      trigger_id: trigger,
      view: modal(destination, typeof initialText === 'string' ? initialText.slice(0, 2000) : ''),
    }, Math.max(1, 2300 - (Date.now() - received)));
    return new Response();
  } catch {
    console.error('anonymous_slack_modal_failed');
    return action.source === 'command'
      ? reply('モーダルを開けませんでした。再度お試しください。')
      : new Response(null, { status: 502 });
  }
}

function handlePostSubmission(
  { destination, user, body, fileList }: SubmitForm & { destination: Destination; user: string },
  slack: ReturnType<typeof slackClient>,
  publish: Publish,
  defer: (work: Promise<void>) => void,
): Response {
  const text = typeof body === 'string' ? body.trim() : '';
  const files = fileList ?? [];
  if (!Array.isArray(files) || files.length > 1 ||
    (files.length === 1 && !/^F[A-Z0-9]+$/.test(files[0]?.id ?? ''))) {
    return formError('image', '画像は1枚まで添付できます。');
  }
  const image = files[0]?.id;
  if (text.length > 2000 || (!text && !image)) {
    return formError('body', '本文（2,000文字以内）または画像を入力してください。');
  }
  defer(publish(destination, text, image).catch(async error => {
    const detail = error instanceof SlackApiError ? `${error.method}:${error.code}` : 'processing_failed';
    console.error('anonymous_slack_publish_failed', image ? 'image' : 'text', detail);
    try {
      await slack('chat.postEphemeral', {
        channel: destination.channel, user,
        text: '投稿結果を確認できませんでした。再送する前に投稿先を確認してください。',
      });
    } catch {
      console.error('anonymous_slack_notification_failed');
    }
  }));
  return new Response();
}

export function createHandler(
  env: NodeJS.ProcessEnv,
  slack: ReturnType<typeof slackClient>,
  publish: Publish,
  defer: (work: Promise<void>) => void,
) {
  const { SLACK_SIGNING_SECRET: secret, SLACK_TEAM_ID: teamId, SLACK_APP_ID: appId } = env;
  const blocked = ids(env.SLACK_BLOCKED_USER_IDS);
  const denied = ids(env.SLACK_DENIED_CHANNEL_IDS);
  const allowed = ids(env.SLACK_ALLOWED_CHANNEL_IDS);

  return async (request: Request): Promise<Response> => {
    const received = Date.now();
    if (!secret || !teamId || !appId || !allowed.size || !env.SLACK_BOT_TOKEN) {
      return new Response(null, { status: 503 });
    }

    const raw = new Uint8Array(await request.arrayBuffer());
    if (!verifySignature(request.headers, raw, secret)) return new Response(null, { status: 401 });

    const action = parseSlackAction(raw, teamId, appId);
    if (action instanceof Response) return action;

    const { user, destination: { channel } } = action;
    const restriction = blocked.has(user) ? 'あなたは匿名投稿を利用できません。' :
      denied.has(channel) || !allowed.has(channel) ? 'このチャンネルでは匿名投稿を利用できません。' : undefined;
    if (restriction) {
      if (action.kind === 'submit_form') return formError('body', restriction);
      return action.source === 'command' ? reply(restriction) : new Response(null, { status: 403 });
    }

    if (action.kind === 'open_form') return openPostForm(action, slack, received);
    return handlePostSubmission(action, slack, publish, defer);
  };
}
