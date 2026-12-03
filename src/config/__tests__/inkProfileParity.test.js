/**
 * 笔刷 profile 必须两端同名同参：JS 的 PenTypes 已经包含 ballpoint/calligraphy，
 * 若原生任一端缺分支就会静默回落成 fountain，用户看到「换了笔但手感没变」。
 */
const fs = require('fs');
const path = require('path');

const java = fs.readFileSync(
  path.join(
    __dirname,
    '../../../android/app/src/main/java/com/zeroisle_notes/ink/InkCore.java',
  ),
  'utf8',
);
const ios = fs.readFileSync(
  path.join(__dirname, '../../../ios/InkKit/InkCore.h'),
  'utf8',
);

describe('ink profile parity', () => {
  test('both platforms define ballpoint and calligraphy brushes', () => {
    expect(java).toContain('BALLPOINT_BRUSH');
    expect(java).toContain('CALLIGRAPHY_BRUSH');
    expect(java).toContain('"ballpoint".equals(profile)');
    expect(java).toContain('"calligraphy".equals(profile)');
    expect(ios).toContain('[profile isEqualToString:@"ballpoint"]');
    expect(ios).toContain('[profile isEqualToString:@"calligraphy"]');
  });

  test('pencil taper weight matches Android (0.15)', () => {
    expect(java).toContain(
      'new Brush("pencil", 0.55f, 0.35f, 0.8f, 0.15f, 0.08f, 0.08f, 0.45f, false)',
    );
    expect(ios).toContain('params.taperWeight = 0.15;');
  });
});
