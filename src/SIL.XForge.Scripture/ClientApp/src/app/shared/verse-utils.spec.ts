import { VerseRef } from '@sillsdev/scripture';
import {
  getBaseVerse,
  getVerseRefFromSegmentRef,
  getVerseStrFromSegmentRef,
  RIGHT_TO_LEFT_MARK,
  verseRefFromMouseEvent
} from './verse-utils';

describe('verse utils', () => {
  describe('getVerseStrFromSegmentRef function', () => {
    it('gets a single verse or verse part', () => {
      expect(getVerseStrFromSegmentRef('verse_1_6')).toEqual('6');
      expect(getVerseStrFromSegmentRef('verse_12_16a')).toEqual('16a');
    });
    it('gets the whole verse string of a combined verse', () => {
      expect(getVerseStrFromSegmentRef('verse_1_6-7')).toEqual('6-7');
      expect(getVerseStrFromSegmentRef('verse_1_6a-7b')).toEqual('6a-7b');
      expect(getVerseStrFromSegmentRef('verse_1_6,8,10')).toEqual('6,8,10');
      expect(getVerseStrFromSegmentRef('verse_1_18,20,22-23')).toEqual('18,20,22-23');
    });
    it('omits the suffix of a segment in a later paragraph', () => {
      expect(getVerseStrFromSegmentRef('verse_1_6/p_1')).toEqual('6');
      expect(getVerseStrFromSegmentRef('verse_1_18,20,22-23/q1_2')).toEqual('18,20,22-23');
    });
    it('removes all right to left marks', () => {
      expect(getVerseStrFromSegmentRef(`verse_1_6${RIGHT_TO_LEFT_MARK}-7`)).toEqual('6-7');
      expect(getVerseStrFromSegmentRef(`verse_1_6${RIGHT_TO_LEFT_MARK},8${RIGHT_TO_LEFT_MARK},10`)).toEqual('6,8,10');
    });
    it('returns undefined when the segment does not belong to a verse', () => {
      expect(getVerseStrFromSegmentRef('s_1')).toBeUndefined();
      expect(getVerseStrFromSegmentRef('verse_1_')).toBeUndefined();
    });
  });

  describe('getBaseVerse function', () => {
    it('gets the segment ref without the paragraph suffix', () => {
      expect(getBaseVerse('verse_1_6/p_1')).toEqual('verse_1_6');
      expect(getBaseVerse('verse_1_6,8,10/p_1')).toEqual('verse_1_6,8,10');
    });
  });

  describe('getVerseRefFromSegmentRef function', () => {
    it('gets the whole combined verse', () => {
      const segmentRef: string = `verse_12_6${RIGHT_TO_LEFT_MARK},8${RIGHT_TO_LEFT_MARK},10/p_1`;
      const verseRef: VerseRef | undefined = getVerseRefFromSegmentRef(40, segmentRef);
      expect(verseRef?.book).toEqual('MAT');
      expect(verseRef?.chapterNum).toEqual(12);
      expect(verseRef?.verseNum).toEqual(6);
      expect(verseRef?.verse).toEqual('6,8,10');
    });
    it('returns undefined when the segment does not belong to a verse', () => {
      expect(getVerseRefFromSegmentRef(40, 's_1')).toBeUndefined();
    });
  });

  describe('verseRefFromMouseEvent function', () => {
    it('gets the whole combined verse of the clicked segment', () => {
      const segment: HTMLElement = document.createElement('usx-segment');
      segment.setAttribute('data-segment', 'verse_1_6,8,10/p_1');
      let verseRef: VerseRef | undefined;
      segment.addEventListener('click', event => (verseRef = verseRefFromMouseEvent(event, 40)));
      segment.click();
      expect(verseRef?.chapterNum).toEqual(1);
      expect(verseRef?.verse).toEqual('6,8,10');
    });
  });
});
