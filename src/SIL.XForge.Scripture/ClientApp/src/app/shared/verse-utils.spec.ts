import { isWellFormedVerseStr } from './verse-utils';

describe('verse utils', () => {
  describe('isWellFormedVerseStr', () => {
    const wellFormed: string[] = ['6', '13a', '13B', '9-10', '14,16', '6-8,10b', '6,6a', '17a-17b', '18A,18b'];
    for (const verseStr of wellFormed) {
      it(`accepts "${verseStr}"`, () => {
        expect(isWellFormedVerseStr(verseStr)).toBe(true);
      });
    }

    const malformed: { verseStr: string; reason: string }[] = [
      { verseStr: '', reason: 'no verse' },
      { verseStr: '6=21', reason: 'unsupported separator' },
      { verseStr: '7_8', reason: 'unsupported separator' },
      { verseStr: '8*13', reason: 'unsupported separator' },
      { verseStr: '9–10', reason: 'en dash' },
      { verseStr: '6-', reason: 'missing end of range' },
      { verseStr: '6,,8', reason: 'empty list item' },
      { verseStr: '6-8-10', reason: 'range with three verses' },
      { verseStr: '13c', reason: 'unsupported segment letter' },
      { verseStr: '13ab', reason: 'two segment letters' },
      { verseStr: '10-6', reason: 'reversed range' },
      { verseStr: '8,6', reason: 'list out of order' },
      { verseStr: '6-6', reason: 'repeated verse' },
      { verseStr: '17b-17a', reason: 'reversed segments' },
      { verseStr: '17a-17A', reason: 'repeated segment' }
    ];
    for (const { verseStr, reason } of malformed) {
      it(`rejects "${verseStr}" (${reason})`, () => {
        expect(isWellFormedVerseStr(verseStr)).toBe(false);
      });
    }
  });
});
