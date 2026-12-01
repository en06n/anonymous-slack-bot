# 開発・検証手順

この手順は `prototype/vercel-slack-bot` ブランチの検証環境向けです。ローカルでの型検査と自動テストの実行方法は [README](../README.md#ローカルで確認する) を参照してください。

## 1. Vercel の検証環境を設定する

検証専用の Vercel プロジェクトを GitHub の `en06n/anonymous-slack-bot` に接続します。

| 設定 | 値 |
| --- | --- |
| Root Directory | 空欄（リポジトリ直下） |
| Framework Preset | Other |
| Node.js Version | 22.x |
| Production Branch | `prototype/vercel-slack-bot` |

既存プロジェクトの Root Directory が `prototype` なら、**Settings → Build and Deployment → Root Directory** で空欄に戻してからデプロイします。検証用プロジェクトの Production URL を Slack の固定の接続先として使います。Slack がログインなしで `POST /api/slack` に到達できるよう、Deployment Protection の設定を確認します。対象ブランチへの push で Vercel がデプロイし、ビルド時に型検査とテストを実行します。GitHub Actions でも同じ検査が走ります。[Vercel のビルド設定](https://vercel.com/docs/builds/configure-a-build#root-directory)・[Vercel の GitHub 連携](https://vercel.com/docs/git/vercel-for-github)

## 2. Slack の検証用 App を作る

1. [slack-manifest.json](../slack-manifest.json) の2か所の URL を、検証用 Vercel プロジェクトの固定 URL に `/api/slack` を付けたものに差し替えます。
2. [Slack App の作成画面](https://api.slack.com/apps/new) で **From an app manifest** を選び、マニフェストを貼り付けます。
3. 既存の `/ano` との競合を避けるため、専用の検証ワークスペースに App をインストールし、検証チャンネルに Bot を招待します。初回は専用のチャンネルで試します。Slack Connect の共有チャンネルやゲストが参加するチャンネルは検証対象外です。

## 3. 環境変数を設定する

検証用 Vercel プロジェクトの **Production** 環境に設定し、再デプロイします。

| 環境変数 | 必須 | 設定する値 |
| --- | --- | --- |
| `SLACK_SIGNING_SECRET` | はい | 検証用 Slack App の Signing Secret |
| `SLACK_BOT_TOKEN` | はい | 検証用ワークスペースにインストールして発行した Bot Token |
| `SLACK_TEAM_ID` | はい | 検証用ワークスペースの ID |
| `SLACK_APP_ID` | はい | 検証用 Slack App の ID |
| `SLACK_ALLOWED_CHANNEL_IDS` | はい | 許可するチャンネル ID をカンマ区切りで指定 |
| `SLACK_BLOCKED_USER_IDS` | 任意 | 利用を拒否するユーザー ID をカンマ区切りで指定 |
| `SLACK_DENIED_CHANNEL_IDS` | 任意 | 拒否するチャンネル ID をカンマ区切りで指定。許可より優先 |

本番移行前に実際の本番利用制限を確認します。検証版のアクセス判定は上記の ID 設定に基づきます。

## 4. 検証用 Slack で動作を確認する

- [ ] デプロイ後、検証用 Slack App から固定 URL に到達できる。
- [ ] PC 版とモバイル版で本文のみ・画像のみ・両方を投稿できる。
- [ ] 親メッセージとスレッド内の返信のどちらから操作しても、同じスレッドに返信できる。
- [ ] 一般メンバーから見た送信者が Bot で、画像のファイル名とメタデータに元画像の情報が残らない。
- [ ] Slack 側に残る元画像を誰が閲覧できるか確認する。
- [ ] 起動直後と連続操作の両方で、Slack への受付応答が3秒以内に届く。
- [ ] Bot 未参加、サイズ超過、壊れた画像、API エラー時の動作を確認する。

自動テストでは署名と時刻、利用制限、フォーム、返信先、投稿完了を待たない受付応答、画像のメタデータ除去を確認できます。実際の Slack API 呼び出しと Vercel 上の応答時間は、上の手順で確認します。

## 本番移行前の確認事項

`waitUntil` で続行する投稿処理は一時的な実行です。本番移行前に、処理が中断したときの再試行と Slack からの再送による二重投稿の防止方法を決めます。元画像の保持期間と管理者を含む閲覧範囲も確認します。[Vercel の waitUntil](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package)・[Slack の署名検証](https://docs.slack.dev/authentication/verifying-requests-from-slack/)・[ファイルの入力](https://docs.slack.dev/reference/block-kit/block-elements/file-input-element/)・[アップロードの確定](https://docs.slack.dev/reference/methods/files.completeUploadExternal/)
