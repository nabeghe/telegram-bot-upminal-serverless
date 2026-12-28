import { chatTracker } from '../core/chat/ChatTracker.js';

/**
 * Tracks when users block/unblock the Manager Bot or add/remove it from chats.
 */
export default async function handleMyChatMember(myChatMember) {
  if (!myChatMember) return;
  await chatTracker.handleMyChatMember(myChatMember);
}
