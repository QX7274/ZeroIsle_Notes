/**
 * 卡片笔记录音元数据序列化（NA-CARD-03）。
 *
 * Realm 不支持对象数组直接落库，卡片录音列表统一存 JSON 字符串；
 * 读取时必须对空值、坏 JSON、非数组历史数据安全降级为空列表。
 */

export const serializeAudioFiles = files =>
  JSON.stringify(Array.isArray(files) ? files : []);

export const parseAudioFiles = value => {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value !== 'string') {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
};

export default { serializeAudioFiles, parseAudioFiles };
