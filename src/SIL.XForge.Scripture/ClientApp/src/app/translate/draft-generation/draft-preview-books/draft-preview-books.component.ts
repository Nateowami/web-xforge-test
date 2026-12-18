import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, Input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { Router } from '@angular/router';
import { TranslocoModule } from '@ngneat/transloco';
import { Canon } from '@sillsdev/scripture';
import { TextInfo } from 'realtime-server/lib/esm/scriptureforge/models/text-info';
import { DeltaOperation } from 'rich-text';
import { map, Observable, tap } from 'rxjs';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { I18nService } from 'xforge-common/i18n.service';
import { filterNullish } from 'xforge-common/util/rxjs-util';
import { TextDocId } from '../../../core/models/text-doc';
import { BuildDto } from '../../../machine-api/build-dto';
import { expectedBookChapters } from '../../../shared/progress-service/progress.service';
import { ChapterSet, VerboseScriptureRange } from '../../../shared/scripture-range';
import { DisplayConfidenceComponent } from '../build-confidences/display-confidence.component';
import { DraftHandlingService } from '../draft-handling.service';
import { hasLowConfidence } from '../draft-utils';

export interface BookWithDraft {
  bookNumber: number;
  bookId: string;
  chaptersInBook: number[];
  /** Chapters drafted for this book, sorted. Empty for a whole-book draft or when the draft has no chapter detail. */
  draftedChapters: number[];
  /** Compact range of drafted chapters (e.g. "30-32"), set only when part of the book was drafted. */
  draftedChapterRange?: string;
  /** Whether or not the build is low quality */
  lowConfidence?: boolean;
}

@Component({
  selector: 'app-draft-preview-books',
  templateUrl: './draft-preview-books.component.html',
  styleUrls: ['./draft-preview-books.component.scss'],
  imports: [AsyncPipe, DisplayConfidenceComponent, MatButton, TranslocoModule]
})
export class DraftPreviewBooksComponent {
  @Input() build: BuildDto | undefined;

  booksWithDrafts$: Observable<BookWithDraft[]> = this.activatedProjectService.changes$.pipe(
    filterNullish(),
    tap(p => (this.projectParatextId = p.data?.paratextId)),
    map(projectDoc => {
      if (projectDoc?.data == null) {
        return [];
      }
      const texts = projectDoc.data.texts;
      let rangeStrings: string[];
      if (this.build == null) {
        // Every book with generated drafts, combined across previous drafts.
        rangeStrings = [projectDoc.data.translateConfig.draftConfig.draftedScriptureRange ?? ''];
      } else {
        // TODO: Support books from multiple translation projects
        rangeStrings = (this.build.additionalInfo?.translationScriptureRanges ?? []).map(range => range.scriptureRange);
      }
      return this.booksWithDraft(VerboseScriptureRange.fromCombinedRanges(rangeStrings), texts);
    })
  );

  protected projectParatextId?: string;
  /** Whether a book's draft is being downloaded to find its first drafted chapter. The book buttons are disabled. */
  protected isLookingUpDraftedChapter = false;
  private destroyed = false;

  constructor(
    private readonly activatedProjectService: ActivatedProjectService,
    private readonly router: Router,
    private readonly draftHandlingService: DraftHandlingService,
    readonly i18n: I18nService,
    destroyRef: DestroyRef
  ) {
    destroyRef.onDestroy(() => (this.destroyed = true));
  }

  linkForBookAndChapter(bookId: string, chapterNumber: number): string[] {
    return ['/projects', this.activatedProjectService.projectId!, 'translate', bookId, chapterNumber.toString()];
  }

  async navigate(book: BookWithDraft): Promise<void> {
    // Go to the first drafted chapter (for a partial draft this is not chapter 1). The chapters of a partial draft can
    // only be chosen from those with text in the drafting source, so the first of them has drafted verses. A whole-book
    // draft has no chapter detail, so look in the draft for the first chapter with drafted verses. Fall back to the
    // book's first chapter, then to chapter 1.
    if (this.isLookingUpDraftedChapter) return;
    let firstChapter: number | undefined = book.draftedChapters[0];
    if (firstChapter == null) {
      const urlBeforeLookup: string = this.router.url;
      this.isLookingUpDraftedChapter = true;
      try {
        firstChapter = await this.firstChapterWithDraftedVerses(book);
      } finally {
        this.isLookingUpDraftedChapter = false;
      }
      // Downloading the draft can take a while. If the user has gone elsewhere meanwhile, do not pull them back.
      if (this.destroyed || this.router.url !== urlBeforeLookup) return;
    }
    firstChapter ??= book.chaptersInBook[0] ?? 1;
    void this.router.navigate(this.linkForBookAndChapter(book.bookId, firstChapter), {
      queryParams: { 'draft-active': true, 'draft-timestamp': this.build?.additionalInfo?.dateGenerated }
    });
  }

  /**
   * Finds the first chapter of the book's draft that has verse text. A whole-book draft contains every chapter of the
   * drafting source, including those whose source verses were blank, so the first chapter may have no draft.
   */
  private async firstChapterWithDraftedVerses(book: BookWithDraft): Promise<number | undefined> {
    const projectId = this.activatedProjectService.projectId;
    if (projectId == null) return undefined;
    const dateGenerated = this.build?.additionalInfo?.dateGenerated;
    const chapterDrafts = await this.draftHandlingService.getBookDraft(new TextDocId(projectId, book.bookNumber, 1), {
      timestamp: dateGenerated == null ? undefined : new Date(dateGenerated)
    });
    const chapters = [...chapterDrafts.entries()]
      .filter(([, ops]) => opsHaveVerseText(ops))
      .map(([chapter]) => Number.parseInt(chapter, 10));
    return chapters.length > 0 ? Math.min(...chapters) : undefined;
  }

  /** Builds the per-book draft info, skipping non-canonical/unknown books, sorted in canonical order. */
  private booksWithDraft(draftedRange: VerboseScriptureRange, texts: TextInfo[]): BookWithDraft[] {
    const books: BookWithDraft[] = [];
    for (const [bookId, draftedChapterSet] of draftedRange.books) {
      const bookNumber = Canon.bookIdToNumber(bookId);
      if (bookNumber <= 0) {
        continue;
      }
      const chaptersInBook = texts.find(t => t.bookNum === bookNumber)?.chapters.map(ch => ch.number) ?? [];
      const draftedChapters = [...draftedChapterSet.chapters].sort((a, b) => a - b);
      // Show a range only when part of the book was drafted. "Whole book" is the canonical chapter count
      // (expectedBookChapters), not the target's current chapters, which may only contain what has been drafted so
      // far. A chapter-less range (a legacy or whole-book draft) has no drafted chapters and shows no range.
      // Assumption: the canonical count comes from eng.vrs, so for a project using a different versification this can
      // be off by a chapter at the end of a book. The exact reference would be the drafting source's chapter count,
      // which is not available in this component.
      const onlyPartDrafted = draftedChapters.length > 0 && draftedChapters.length < expectedBookChapters(bookId);
      books.push({
        bookNumber: bookNumber,
        bookId: bookId,
        chaptersInBook: chaptersInBook,
        draftedChapters: draftedChapters,
        draftedChapterRange: onlyPartDrafted ? new ChapterSet(draftedChapters).toStringForDisplay() : undefined,
        lowConfidence: hasLowConfidence(this.build, bookId)
      });
    }
    return books.sort((a, b) => a.bookNumber - b.bookNumber);
  }
}

/**
 * Whether any verse segment has text. Other text does not count: each chapter of a draft can carry a remark saying it
 * was generated by AI, and chapter 1 also carries the book heading. This is stricter than
 * DraftHandlingService.opsHaveContent, which the editor uses to decide whether a chapter has a draft, so the chapter
 * found is never one the editor calls empty. A chapter with only the remark is skipped on purpose: the editor shows it
 * as drafted, but its verses are blank.
 */
function opsHaveVerseText(ops: DeltaOperation[]): boolean {
  return ops.some(
    op =>
      typeof op.insert === 'string' &&
      op.insert.trim() !== '' &&
      typeof op.attributes?.segment === 'string' &&
      op.attributes.segment.startsWith('verse_')
  );
}
