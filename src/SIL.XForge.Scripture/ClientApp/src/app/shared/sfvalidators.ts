import {
  AbstractControl,
  FormGroupDirective,
  NgForm,
  UntypedFormControl,
  UntypedFormGroup,
  ValidationErrors,
  ValidatorFn
} from '@angular/forms';
import { ErrorStateMatcher } from '@angular/material/core';
import { VerseRef } from '@sillsdev/scripture';
import { SelectableProject } from '../core/models/selectable-project';
import { TextsByBookId } from '../core/models/texts-by-book-id';

/** Whether the verse is in a chapter of the given texts, between verse 1 and the chapter's last verse. */
export function isVerseInTexts(verseRef: VerseRef, textsByBookId: TextsByBookId): boolean {
  const chapter = textsByBookId[verseRef.book]?.chapters.find(c => c.number === verseRef.chapterNum);
  return chapter != null && verseRef.verseNum >= 1 && verseRef.verseNum <= chapter.lastVerse;
}

/**
 * Whether the verse part of a reference is written as verse numbers, optionally with a segment letter, that are joined
 * by commas and dashes, such as 3, 3a or 3-5,7. VerseRef accepts anything that starts with a digit, such as 3–5 with an
 * en dash, which it treats as verse 3.
 */
export function isVerseFormatValid(verse: string): boolean {
  // basic test that the verse contains only the allowed characters
  const ALLOWED_CHARS_REGEXP = /^\d{1,}[0-9abAB,-]{0,}$/;
  // any valid letter followed by anything other than a comma or dash is not valid
  const LETTER_COMMA_DASH_REGEXP = /[abAB][^,-]/;
  // any non-digit character following a comma or dash is disallowed
  const COMMA_DASH_DIGIT_REGEXP = /[,-]\D/;
  // a range with more than one dash is not valid, and VerseRef.allVerses() ignores what follows the second dash
  const MULTIPLE_DASHES_REGEXP = /-[^,]*-/;
  return (
    ALLOWED_CHARS_REGEXP.test(verse) &&
    !LETTER_COMMA_DASH_REGEXP.test(verse) &&
    !COMMA_DASH_DIGIT_REGEXP.test(verse) &&
    !MULTIPLE_DASHES_REGEXP.test(verse)
  );
}

export type VerseRangeError = 'verseDifferentBookOrChapter' | 'verseBeforeStart';

/** Returns why a verse range from start to end is not allowed, or null if it is in one chapter and in order. */
export function verseRangeError(start: VerseRef, end: VerseRef): VerseRangeError | null {
  if (start.BBBCCC !== end.BBBCCC) {
    return 'verseDifferentBookOrChapter';
  }
  return start.verseNum <= end.verseNum ? null : 'verseBeforeStart';
}

export class SFValidators {
  static verseStr(textsByBookId?: TextsByBookId): ValidatorFn {
    return function validateVerseStr(control: AbstractControl): ValidationErrors | null {
      if (!control.value) {
        return null;
      }

      const { verseRef } = VerseRef.tryParse(control.value);
      if (!verseRef.valid || verseRef.hasMultiple) {
        return { verseFormat: true };
      }
      const versePart = (control.value as string).split(':')[1];
      if (!isVerseFormatValid(versePart)) {
        return { verseFormat: true };
      }

      if (textsByBookId == null) {
        return null;
      }

      return isVerseInTexts(verseRef, textsByBookId) ? null : { verseRange: true };
    };
  }

  static selectableProject(canBeBlank: boolean = false): ValidatorFn {
    return function validateProject(control: AbstractControl): ValidationErrors | null {
      if (control.value == null || (canBeBlank && control.value === '')) {
        return null;
      }
      const selectedProject = control.value as SelectableProject;
      if (selectedProject.paratextId != null && selectedProject.name != null) {
        return null;
      }
      return { invalidSelection: true };
    };
  }

  static verseStartBeforeEnd(group: AbstractControl): ValidationErrors | null {
    if (!(group instanceof UntypedFormGroup)) {
      return null;
    }
    const scriptureStart = group.controls.scriptureStart.value;
    const scriptureEnd = group.controls.scriptureEnd.value;
    const { verseRef: scriptureStartRef } = VerseRef.tryParse(scriptureStart != null ? scriptureStart : '');
    const { verseRef: scriptureEndRef } = VerseRef.tryParse(scriptureEnd != null ? scriptureEnd : '');
    if (
      !scriptureStartRef.valid ||
      !scriptureEndRef.valid ||
      group.controls.scriptureStart.errors ||
      group.controls.scriptureEnd.errors
    ) {
      return null;
    }
    const error: VerseRangeError | null = verseRangeError(scriptureStartRef, scriptureEndRef);
    return error == null ? null : { [error]: true };
  }

  static requireIfEndReferenceProvided(group: UntypedFormGroup): ValidationErrors | null {
    return group.controls.scriptureEnd.value && !group.controls.scriptureStart.value
      ? { startReferenceRequired: true }
      : null;
  }

  /**
   *
   * @param control The control.
   * @returns null when the parentheses are balanced, an object with unbalancedParentheses as true when not.
   */
  static balancedParentheses(control: AbstractControl | null): ValidationErrors | null {
    const error = { unbalancedParentheses: true };
    if (control?.value == null || control.value.length === 0) {
      return null;
    }

    for (const line of control.value.split(/\r?\n/)) {
      let depth = 0;
      for (const char of line) {
        if (char === '(') {
          depth++;
        } else if (char === ')') {
          depth--;
          if (depth < 0) return error;
        }
      }
      if (depth !== 0) return error;
    }

    // All lines are balanced
    return null;
  }
}

/**
 * An error state matcher for the end reference text field to match when the field should be styled
 * with red outline. This prevents the end reference text field from showing red outline if the
 * start reference is already invalid
 */
export class ParentAndStartErrorStateMatcher implements ErrorStateMatcher {
  isErrorState(control: UntypedFormControl | null, _form: FormGroupDirective | NgForm | null): boolean {
    if (control == null || control.parent == null) {
      return false;
    }

    const invalidCtrl = control.invalid && control.parent.dirty;
    const invalidParent =
      control.parent.controls['scriptureStart'].valid &&
      (control.parent.hasError('verseDifferentBookOrChapter') || control.parent.hasError('verseBeforeStart'));
    return (
      (control.touched && invalidCtrl) ||
      ((control.touched || control.parent.controls['scriptureStart'].touched) && invalidParent)
    );
  }
}

/**
 * An error state matcher for the start reference text field to match when the field should be styled with red outline
 */
export class StartReferenceRequiredErrorStateMatcher implements ErrorStateMatcher {
  isErrorState(control: UntypedFormControl | null, _form: FormGroupDirective | NgForm | null): boolean {
    if (control == null || control.parent == null) {
      return false;
    }

    const invalidCtrl = control.invalid;
    const endReferenceExists =
      control.parent.controls['scriptureEnd'].value &&
      control.parent.controls['scriptureEnd'].dirty &&
      control.parent.controls['scriptureEnd'].touched;
    return (control.touched && invalidCtrl) || (endReferenceExists && !control.value);
  }
}
