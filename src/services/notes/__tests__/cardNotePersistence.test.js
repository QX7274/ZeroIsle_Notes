/**
 * 卡片笔记录音元数据序列化（NA-CARD-03）。
 */
import {
  parseAudioFiles,
  serializeAudioFiles,
} from '../cardNotePersistence';

const files = [
  {
    id: 'audio-1',
    path: 'file:///tmp/recording-1.m4a',
    duration: 12,
    timestamp: '2026-12-09 10:00:00',
    name: '录音_10:00:00',
  },
];

describe('cardNotePersistence', () => {
  test('录音列表序列化后可完整读回', () => {
    const value = serializeAudioFiles(files);
    expect(typeof value).toBe('string');
    expect(parseAudioFiles(value)).toEqual(files);
  });

  test('非数组输入序列化为空数组', () => {
    expect(parseAudioFiles(serializeAudioFiles(null))).toEqual([]);
    expect(parseAudioFiles(serializeAudioFiles('bad'))).toEqual([]);
  });

  test('空值、坏 JSON、非数组历史值安全降级', () => {
    expect(parseAudioFiles(null)).toEqual([]);
    expect(parseAudioFiles('')).toEqual([]);
    expect(parseAudioFiles('{bad json')).toEqual([]);
    expect(parseAudioFiles('{"a":1}')).toEqual([]);
    expect(parseAudioFiles(42)).toEqual([]);
  });

  test('兼容已经以数组形式存在的历史值', () => {
    expect(parseAudioFiles(files)).toEqual(files);
  });
});
