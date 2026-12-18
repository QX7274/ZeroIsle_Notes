/**
 * AUD-B-005 回归：语音识别结果必须写入输入框，停止识别后不得再走
 * 「录音文件不存在」的假转写链路。
 */
const fs = require('fs');
const path = require('path');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

describe('AI assistant voice input (AUD-B-005)', () => {
  test('ChatInput 支持受控值，屏幕把识别结果写入输入框', () => {
    const inputSource = read('..', '..', 'components', 'ai', 'ChatInput.js');
    expect(inputSource).toContain('value !== undefined');
    expect(inputSource).toContain('onChangeText');

    const screenSource = read('AIAssistantScreen.js');
    expect(screenSource).toContain('value={inputText}');
    expect(screenSource).toContain('onChangeText={setInputText}');
    expect(screenSource).toContain('setInputText(recognizedText)');
  });

  test('停止语音后不再对不存在的录音文件做转写', () => {
    const screenSource = read('AIAssistantScreen.js');
    expect(screenSource).not.toContain('transcribeAudio');
    expect(screenSource).not.toContain('audioFilePath');
    expect(screenSource).not.toContain('RNFS');
    expect(screenSource).toContain("nativeAudioService.stopSpeechToText()");
  });
});
