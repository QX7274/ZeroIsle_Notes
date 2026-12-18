/**
 * NA-CARD-05/06 回归契约：
 * - 暂停语音识别必须真正阻止后续结果写入正文（回调在空依赖 effect 里，
 *   只能读 ref，不能读 state）；
 * - 录音完成弹窗不再提供「请重新说一遍」的假转写入口，也不再插入
 *   「点击播放录音」这种不可点击的假链接。
 *
 * 该屏依赖多个原生模块，挂载成本高；这里锁定回调结构与文案，
 * 行为回归由真机/模拟器补证。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'CardNoteScreen.js'),
  'utf8'
);

describe('card note voice pause/honesty contract', () => {
  test('pause flag is mirrored into a ref used by speech listeners', () => {
    expect(source).toContain('const isVoicePausedRef = useRef(false);');
    expect(source).toContain('isVoicePausedRef.current = true;');
    expect(source).toContain('isVoicePausedRef.current = false;');

    const partial = source.slice(
      source.indexOf('const speechPartialResultsListener'),
      source.indexOf('const speechResultsListener')
    );
    expect(partial).toContain('!isVoicePausedRef.current');

    const results = source.slice(
      source.indexOf('const speechResultsListener'),
      source.indexOf('const speechErrorListener')
    );
    expect(results).toContain('if (isVoicePausedRef.current)');
    expect(results).toContain("setPartialText('');");
  });

  test('recording dialog no longer promises transcription or a fake play link', () => {
    expect(source).not.toContain('请重新说一遍内容');
    expect(source).not.toContain('点击播放录音');
    expect(source).not.toContain("text: '转为文字'");
    expect(source).toContain('插入录音标记');
    expect(source).toContain('[录音：');
  });
});

describe('card note back-save and image persistence contract', () => {
  test('back awaits save and offers stay-or-exit on failure', () => {
    expect(source).toContain('const handleCardBack = async () => {');
    expect(source).toContain('await saveNote();');
    expect(source).toContain("onBack={handleCardBack}");
    expect(source).toContain('onPress={handleCardBack}');
    expect(source).toContain("text: '仍然退出'");
  });

  test('picked images are copied out of the temporary directory', () => {
    expect(source).toContain('RNFS.copyFile(sourceUri, dest);');
    expect(source).toContain('RNFS.DocumentDirectoryPath');
    expect(source).not.toContain("setCardData(prev => ({ ...prev, [imageField]: response.assets[0].uri }));");
  });

  test('header save button meets the 44dp touch target', () => {
    const style = source.slice(source.indexOf('saveButton: {'), source.indexOf('wordCount: {'));
    expect(style).toContain('minHeight: 44');
    expect(style).toContain('minWidth: 64');
  });
});
