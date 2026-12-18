import { Share } from 'react-native';

/**
 * 统一封装 RN Share，便于在 Jest 里替换为可断言的桩。
 * 这里不做静默降级：不支持分享时抛错，由调用方给出用户可见提示。
 */
export async function shareFile({ title, message, url }) {
  if (!Share?.share) {
    throw new Error('当前环境不支持系统分享');
  }
  return Share.share({ title, message, url });
}

export default shareFile;
