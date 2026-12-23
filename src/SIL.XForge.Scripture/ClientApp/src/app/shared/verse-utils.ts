import { Canon, VerseRef } from '@sillsdev/scripture';
import { attributeFromMouseEvent } from './utils';

// Regular expression for getting the verse from a segment ref. The verse is everything up to the slash, if any, since it
// can be a list or range of any length. e.g. verse_1_3,4-6/p_1
// Some projects will have right to left marks in the segment attribute, which are part of the match
const VERSE_FROM_SEGMENT_REF_REGEX = /verse_\d+_(\d[^\/]*)/;
// Regular expression for the verse segment ref of scripture content
export const VERSE_REGEX = /verse_[0-9]+_[0-9]+/;
export const RIGHT_TO_LEFT_MARK = '\u200f';
export const LEFT_TO_RIGHT_EMBEDDING = '\u202A';
export const POP_DIRECTIONAL_FORMATTING = '\u202C';

/** Consecutive verses, including both ends. Used to find out whether verse strings overlap. */
interface VerseNumberRange {
  first: number;
  last: number;
}

/**
 * Returns the base verse of the segment ref. e.g. 'verse_1_5'
 * @return The segment ref of the first segment in the verse, or undefined if the segment does not belong to a verse.
 */
export function getBaseVerse(segmentRef: string): string | undefined {
  const matchArray: RegExpExecArray | null = VERSE_FROM_SEGMENT_REF_REGEX.exec(segmentRef);
  return matchArray == null ? undefined : matchArray[0];
}

export function getVerseRefFromSegmentRef(bookNum: number, segmentRef: string): VerseRef | undefined {
  const baseRef: string | undefined = getBaseVerse(segmentRef);
  if (baseRef == null) {
    return undefined;
  }
  const parts = removeRightToLeftMarks(baseRef).split('_');
  return new VerseRef(Canon.bookNumberToId(bookNum), parts[1], parts[2]);
}

/** Returns the verse string from a segment ref. e.g. 6, 6a, 6-7, 6,8 or 3,4-6 */
export function getVerseStrFromSegmentRef(segmentRef: string): string | undefined {
  const match: RegExpExecArray | null = VERSE_FROM_SEGMENT_REF_REGEX.exec(segmentRef);
  if (match != null) {
    return removeRightToLeftMarks(match[1]);
  }
  return undefined;
}

/** Removes all right to left marks. VerseRef only removes the first one, and a list of verses can have several. */
function removeRightToLeftMarks(str: string): string {
  return str.replaceAll(RIGHT_TO_LEFT_MARK, '');
}

/**
 * Whether two verse strings have any verse number in common, ignoring letters.
 * e.g. 3 overlaps 2-4, 2-3 overlaps 3-4, 6 overlaps 6a, 7 overlaps 5,7 but 6 does not
 */
export function verseStrsOverlap(verseStr1: string, verseStr2: string): boolean {
  const ranges1: VerseNumberRange[] = getVerseNumberRanges(verseStr1);
  const ranges2: VerseNumberRange[] = getVerseNumberRanges(verseStr2);
  return ranges1.some(range1 => ranges2.some(range2 => range1.first <= range2.last && range1.last >= range2.first));
}

/** Gets the range covered by each comma separated part of a verse string. e.g. 3,4-6a gives 3 to 3 and 4 to 6 */
function getVerseNumberRanges(verseStr: string): VerseNumberRange[] {
  return verseStr
    .split(',')
    .map(part => getVerseNumbersFromStr(part))
    .filter(numbers => numbers.length > 0)
    .map(numbers => ({ first: numbers[0], last: numbers[numbers.length - 1] }));
}

export function verseSlug(verse: VerseRef): string {
  return 'verse_' + verse.chapterNum + '_' + (verse.verse == null ? verse.verseNum : verse.verse);
}

/**
 * Combines start and end verse reference strings into a single VerseRef.
 * @param startStr The starting verse reference string.
 * @param endStr The optional ending verse reference string.
 * @returns A VerseRef representing the range, single verse, or undefined if invalid.
 */
export function combineVerseRefStrs(startStr: string, endStr?: string): VerseRef | undefined {
  if (startStr === '') {
    // no start ref
    return undefined;
  }

  const start = VerseRef.tryParse(startStr);
  if (!start.success) {
    // invalid start ref
    return undefined;
  }

  if (endStr == null || endStr === '') {
    // no end ref
    return start.verseRef;
  }

  const end = VerseRef.tryParse(endStr);
  if (!end.success || start.verseRef.BBBCCC !== end.verseRef.BBBCCC) {
    // invalid end ref
    return undefined;
  }

  if (start.verseRef.equals(end.verseRef)) {
    // start and end refs are the same
    return start.verseRef;
  }

  // range
  const rangeStr = `${startStr}-${end.verseRef.verse}`;
  const range = VerseRef.tryParse(rangeStr);
  if (!range.success) {
    return undefined;
  }
  return range.verseRef;
}

/**
 * Get the verses numbers from a verse reference.
 * @returns The verse numbers in the VerseRef as integers.
 * */
export function getVerseNumbers(verseRef: VerseRef): number[] {
  if (verseRef.verse == null) {
    return [verseRef.verseNum]; // no bridge or segment info included in verse
  }
  return getVerseNumbersFromStr(verseRef.verse);
}

/** Gets the numbers written in a verse string, without filling in ranges. e.g. 3,4-6a gives 3, 4 and 6 */
function getVerseNumbersFromStr(verseStr: string): number[] {
  const verseNumbers: string[] = verseStr.match(/[0-9]+/g) ?? [];
  return verseNumbers.map(verseNumber => Number.parseInt(verseNumber));
}

export function verseRefFromMouseEvent(event: MouseEvent, bookNum: number): VerseRef | undefined {
  const clickSegment = attributeFromMouseEvent(event, 'USX-SEGMENT', 'data-segment');
  if (clickSegment == null) {
    return undefined;
  }
  const segmentParts = removeRightToLeftMarks(clickSegment).split('_', 3);
  const versePart = segmentParts[2].split('/')[0];
  return new VerseRef(Canon.bookNumberToId(bookNum), segmentParts[1], versePart);
}
