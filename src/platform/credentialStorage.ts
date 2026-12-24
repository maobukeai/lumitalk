import type { SecretStore } from '../ports/secretStore';

const removal = '要移除凭证，请分别在语音、文字和书源设置里断开或清除。';

export function credentialStorageNotice({ storageKind }: SecretStore) {
  switch (storageKind) {
    case 'windows':
      return {
        label: 'Windows 凭据管理器',
        description: 'AI 密钥和书源凭证保存在 Windows 凭据管理器中，关闭窗口后仍会保留。' + removal,
      };
    case 'device':
      return { label: '设备安全存储', description: 'AI 密钥和书源凭证存入设备安全存储。' + removal };
    case 'localStorage':
      return {
        label: '浏览器本地存储',
        description: '本机预览将密钥和书源凭证存入 localStorage，关闭标签页后仍会保留。' + removal,
      };
    case 'sessionStorage':
      return {
        label: '浏览器标签页会话',
        description: '密钥和书源凭证仅存于当前标签页会话（sessionStorage），关闭标签页即清除。' + removal,
      };
    case 'memory':
      return { label: '临时内存', description: '密钥和书源凭证仅保存在内存中，重新加载应用后需要重新填写。' };
    default:
      return { label: '本机', description: removal };
  }
}
