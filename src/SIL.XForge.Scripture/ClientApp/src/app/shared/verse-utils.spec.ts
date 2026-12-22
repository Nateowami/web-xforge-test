import { VerseRef } from '@sillsdev/scripture';
import { getSegmentsInVerses } from './verse-utils';

describe('verse utils', () => {
  describe('getSegmentsInVerses', () => {
    const segmentRefs: string[] = [
      's_1',
      'verse_1_1-3',
      'verse_1_1-3/p_1',
      's_2',
      'verse_1_4',
      'verse_1_5',
      'verse_1_6-7'
    ];
    const combinedVerseSegmentRefs: string[] = ['verse_1_1-3', 'verse_1_1-3/p_1', 's_2'];

    for (const verse of ['1', '2', '3']) {
      it(`gets the segments of verses 1-3 for verse ${verse}`, () => {
        expect(getSegmentsInVerses(segmentRefs, new VerseRef('MAT', '1', verse))).toEqual(combinedVerseSegmentRefs);
      });
    }

    it('gets only the segments of a verse next to combined verses', () => {
      expect(getSegmentsInVerses(segmentRefs, new VerseRef('MAT', '1', '4'))).toEqual(['verse_1_4']);
    });

    it('gets segments that partly overlap, or are within, a verse range', () => {
      expect(getSegmentsInVerses(segmentRefs, new VerseRef('MAT', '1', '3-6'))).toEqual([
        ...combinedVerseSegmentRefs,
        'verse_1_4',
        'verse_1_5',
        'verse_1_6-7'
      ]);
    });
  });
});
