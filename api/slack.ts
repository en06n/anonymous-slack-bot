import { waitUntil } from '@vercel/functions';
import { createHandler } from '../src/handler.js';
import { publishImage } from '../src/image.js';
import { slackClient } from '../src/slack.js';

const token = process.env.SLACK_BOT_TOKEN ?? '';
const slack = slackClient(token);
type PublishPost = Parameters<typeof createHandler>[2];

const publishPost: PublishPost = async ({ channel, thread }, text, image) => {
  if (image) {
    await publishImage(slack, token, image, channel, thread, text);
    return;
  }
  await slack('chat.postMessage', {
    channel, text, thread_ts: thread, mrkdwn: false, unfurl_links: false, unfurl_media: false,
  });
};

const handleSlackRequest = createHandler(process.env, slack, publishPost, waitUntil);

export function POST(request: Request): Promise<Response> {
  return handleSlackRequest(request);
}
