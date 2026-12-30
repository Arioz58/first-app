import { finishReply } from '../modules/nexa-calls';
import { sendReplyFromNotification } from './notifications';

/** Tâche « NexaReply » (Android, `modules/nexa-calls/…/ReplyService.kt`), déclarée dans `index.js`. */
export default async (args: { conversationId?: string; text?: string; replyId: string }) => {
  try {
    if (args.conversationId && args.text) {
      await sendReplyFromNotification(args.conversationId, args.text, args.replyId);
    }
  } finally {
    finishReply(args.replyId);
  }
};
