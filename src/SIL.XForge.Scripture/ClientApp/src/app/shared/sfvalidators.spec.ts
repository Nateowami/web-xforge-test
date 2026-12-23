import { fakeAsync } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { VerseRef } from '@sillsdev/scripture';
import { TextsByBookId } from '../core/models/texts-by-book-id';
import { isVerseFormatValid, isVerseInTexts, SFValidators, verseRangeError } from './sfvalidators';

describe('SFValidators', () => {
  describe('balanced parentheses', () => {
    it('no error on null control', fakeAsync(() => {
      expect(SFValidators.balancedParentheses(null)).toBeNull();
    }));

    it('no error on null or empty value', fakeAsync(() => {
      expect(SFValidators.balancedParentheses(new FormControl(null))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl(''))).toBeNull();
    }));

    it('no error if brackets match or are missing', fakeAsync(() => {
      expect(SFValidators.balancedParentheses(new FormControl('a'))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl('a()'))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl('(a)'))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl('((a))'))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl('(())\n()'))).toBeNull();
      expect(SFValidators.balancedParentheses(new FormControl('(())\n(())\n(())\n'))).toBeNull();
    }));

    it('error when brackets are not closed', fakeAsync(() => {
      expect(SFValidators.balancedParentheses(new FormControl('('))).toEqual({ unbalancedParentheses: true });
      expect(SFValidators.balancedParentheses(new FormControl(')'))).toEqual({ unbalancedParentheses: true });
      expect(SFValidators.balancedParentheses(new FormControl('(()'))).toEqual({ unbalancedParentheses: true });
      expect(SFValidators.balancedParentheses(new FormControl('()))'))).toEqual({ unbalancedParentheses: true });
      expect(SFValidators.balancedParentheses(new FormControl('(\n)'))).toEqual({ unbalancedParentheses: true });
      expect(SFValidators.balancedParentheses(new FormControl('(()\n)'))).toEqual({ unbalancedParentheses: true });
    }));
  });

  describe('isVerseInTexts', () => {
    const textsByBookId: TextsByBookId = {
      MAT: {
        bookNum: 40,
        hasSource: false,
        chapters: [{ number: 1, lastVerse: 25, isValid: true, permissions: {} }],
        permissions: {}
      }
    };

    it('accepts verses from 1 to the last verse of a chapter in the texts', () => {
      expect(isVerseInTexts(new VerseRef('MAT 1:1'), textsByBookId)).toBe(true);
      expect(isVerseInTexts(new VerseRef('MAT 1:25'), textsByBookId)).toBe(true);
    });

    it('rejects verses past the end of the chapter, and chapters or books not in the texts', () => {
      expect(isVerseInTexts(new VerseRef('MAT 1:26'), textsByBookId)).toBe(false);
      expect(isVerseInTexts(new VerseRef('MAT 2:1'), textsByBookId)).toBe(false);
      expect(isVerseInTexts(new VerseRef('MRK 1:1'), textsByBookId)).toBe(false);
    });
  });

  describe('isVerseFormatValid', () => {
    it('accepts verses, segments, ranges and lists', () => {
      for (const verse of ['3', '12', '3a', '3B', '3-5', '3a-4b', '3,5', '1-3,5-7']) {
        expect(isVerseFormatValid(verse)).withContext(verse).toBe(true);
      }
    });

    it('rejects other characters, and misplaced letters and separators', () => {
      for (const verse of ['', 'a', '3–5', '3c', '3ab', '3a5', '3;5', '3.', '3/4', '3--5', '3,,5', '3-a', '1-3-5']) {
        expect(isVerseFormatValid(verse)).withContext(verse).toBe(false);
      }
    });
  });

  describe('verseStr', () => {
    it('allows a single verse but not a malformed verse or a range', () => {
      const validate = SFValidators.verseStr();
      expect(validate(new FormControl('MAT 1:3'))).toBeNull();
      expect(validate(new FormControl('MAT 1:3a'))).toBeNull();
      expect(validate(new FormControl('MAT 1:3–5'))).toEqual({ verseFormat: true });
      expect(validate(new FormControl('MAT 1:3/4'))).toEqual({ verseFormat: true });
      expect(validate(new FormControl('MAT 1:3-5'))).toEqual({ verseFormat: true });
    });
  });

  describe('verseRangeError', () => {
    it('allows a range in one chapter that does not end before it starts', () => {
      expect(verseRangeError(new VerseRef('MAT 1:2'), new VerseRef('MAT 1:2'))).toBeNull();
      expect(verseRangeError(new VerseRef('MAT 1:2'), new VerseRef('MAT 1:4'))).toBeNull();
    });

    it('says why a range is not allowed', () => {
      expect(verseRangeError(new VerseRef('MAT 1:4'), new VerseRef('MAT 1:2'))).toBe('verseBeforeStart');
      expect(verseRangeError(new VerseRef('MAT 1:4'), new VerseRef('MAT 2:2'))).toBe('verseDifferentBookOrChapter');
      expect(verseRangeError(new VerseRef('MAT 1:4'), new VerseRef('MRK 1:5'))).toBe('verseDifferentBookOrChapter');
    });
  });
});
