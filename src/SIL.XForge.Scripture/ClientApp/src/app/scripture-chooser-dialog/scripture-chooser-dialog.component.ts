import { CdkScrollable } from '@angular/cdk/scrolling';
import { Component, DestroyRef, Inject, OnInit } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogContent, MatDialogRef, MatDialogTitle } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { TranslocoModule } from '@ngneat/transloco';
import { Canon, VerseRef } from '@sillsdev/scripture';
import {
  catchError,
  from,
  map,
  merge,
  Observable,
  of,
  share,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  timer
} from 'rxjs';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { I18nService } from 'xforge-common/i18n.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { TextDocId } from '../core/models/text-doc';
import { TextsByBookId } from '../core/models/texts-by-book-id';
import { SFProjectService } from '../core/sf-project.service';

export interface ScriptureChooserDialogData {
  /** Starting verse selection, to highlight */
  input?: VerseRef;

  /** Set of books and chapters to make available for selection */
  booksAndChaptersToShow: TextsByBookId;

  /** Starting verse of a range, that this dialog will be used to select the end
   *  of. If present, the dialog will only show a verse picker, for the start
   *  verse and verses following thru the end of the chapter.
   *  A value of null or undefined will cause normal dialog behaviour of
   *  book,chapter,verse selection. */
  rangeStart?: VerseRef;

  /** Can be used to exclude the selection of verses - useful for when only
   *  wanting to return a book and chapter.
   */
  includeVerseSelection?: boolean;

  /** Project whose chapter text is read so that only verses that have a verse marker in the text are offered.
   *  If not given, every verse from 1 through the last verse of the chapter is offered. */
  projectId?: string;
}

/** Dialog to allow selection of a particular Scripture reference. */
@Component({
  selector: 'app-scripture-reference-chooser',
  templateUrl: './scripture-chooser-dialog.component.html',
  styleUrls: ['./scripture-chooser-dialog.component.scss'],
  imports: [
    TranslocoModule,
    MatDialogTitle,
    MatIconButton,
    MatIcon,
    CdkScrollable,
    MatDialogContent,
    MatButton,
    MatProgressBar
  ]
})
export class ScriptureChooserDialogComponent implements OnInit {
  showing: 'books' | 'chapters' | 'verses' | 'rangeEnd' = 'books';
  otBooks: string[] = [];
  ntBooks: string[] = [];
  dcBooks: string[] = [];
  chapters: number[] = [];
  /** Verses offered in the verse or end verse pane. */
  verses: number[] = [];
  /** Whether the chapter text that decides which verses to offer is still loading. */
  versesLoading: boolean = false;
  closeFocuses: number = 0;

  /** User's selection */
  selection: { book?: string; chapter?: string; verse?: string } = {};

  /** How long to wait for the chapter text before offering every verse while it keeps loading. Offline, a chapter that
   *  is not stored on the device never loads. */
  private static readonly textLoadTimeoutMs: number = 1500;

  /** Emits the chapter to offer verses from when the verse or end verse pane is shown. For the end verse pane,
   *  startingWithVerse is the first verse to offer. */
  private readonly versePaneShown$ = new Subject<{ bookId: string; chapter: string; startingWithVerse?: number }>();

  constructor(
    public dialogRef: MatDialogRef<ScriptureChooserDialogComponent>,
    readonly i18n: I18nService,
    private readonly projectService: SFProjectService,
    private readonly errorReportingService: ErrorReportingService,
    destroyRef: DestroyRef,
    @Inject(MAT_DIALOG_DATA) public data: ScriptureChooserDialogData
  ) {
    this.versePaneShown$
      .pipe(
        // Switching drops the text of a chapter the user left before it loaded
        switchMap(pane => {
          const verses: number[] = this.versesOf(pane.bookId, pane.chapter, pane.startingWithVerse) ?? [];
          return this.verseNumbersInText$(pane.bookId, +pane.chapter).pipe(
            map(inText => ({
              // The end verse pane keeps its start verse, so a range can end where it starts even if a typed start
              // verse has no verse marker
              verses:
                inText == null ? verses : verses.filter(verse => verse === pane.startingWithVerse || inText.has(verse)),
              loading: false
            })),
            // Offer no verses until the text has loaded, rather than offer verses that may be about to disappear
            startWith({ verses: [], loading: true })
          );
        }),
        quietTakeUntilDestroyed(destroyRef)
      )
      .subscribe(pane => {
        this.verses = pane.verses;
        this.versesLoading = pane.loading;
      });
  }

  get hasOTBooks(): boolean {
    return this.otBooks.length > 0;
  }

  private get hasMultipleBooks(): boolean {
    return this.otBooks.length + this.ntBooks.length > 1;
  }

  ngOnInit(): void {
    const books = Object.keys(this.data.booksAndChaptersToShow);
    this.otBooks = books
      .filter(book => Canon.isBookOT(book))
      .sort((a, b) => Canon.bookIdToNumber(a) - Canon.bookIdToNumber(b));
    this.ntBooks = books
      .filter(book => Canon.isBookNT(book))
      .sort((a, b) => Canon.bookIdToNumber(a) - Canon.bookIdToNumber(b));
    this.dcBooks = books
      .filter(book => Canon.isBookDC(book))
      .sort((a, b) => Canon.bookIdToNumber(a) - Canon.bookIdToNumber(b));

    if (this.data.rangeStart != null) {
      const rangeStart = this.data.rangeStart;
      // Is rangeStart for a book and chapter in the list we know about, and
      // with a verse not greater than the last verse of that chapter?
      if (books.includes(rangeStart.book)) {
        const chapter = this.data.booksAndChaptersToShow[rangeStart.book].chapters.find(
          c => c.number === rangeStart.chapterNum
        );
        if (chapter != null && rangeStart.verseNum <= chapter.lastVerse) {
          this.selection.book = this.data.rangeStart.book;
          this.selection.chapter = this.data.rangeStart.chapter;
          this.showRangeEndSelection();
          return;
        }
      }
    }
    // When there is only one book available then start at the chapters view
    if (!this.hasMultipleBooks) {
      this.onClickBook(Object.keys(this.data.booksAndChaptersToShow)[0]);
    }
  }

  onCloseFocus(event: Event): void {
    // Blur close button when dialog first loads, since it looks visually unappealing.
    // Don't subsequently blur the close button if the user tabs over to it.
    const focuses = ++this.closeFocuses;
    setTimeout(() => {
      if (focuses <= 1) {
        (event.target as HTMLElement).blur();
      }
    }, 1);
  }

  onClickBook(book: string): void {
    this.selection.book = book;
    this.showChapterSelection();
  }

  onClickChapter(chapter: number): void {
    this.selection.chapter = chapter.toString();
    if (this.data.includeVerseSelection === false) {
      this.dialogRef.close(new VerseRef(this.selection.book!, this.selection.chapter!, ''));
    } else {
      this.showVerseSelection();
    }
  }

  onClickVerse(verse: number): void {
    this.selection.verse = verse.toString();
    this.dialogRef.close(new VerseRef(this.selection.book!, this.selection.chapter!, this.selection.verse));
  }

  onClickBackoutButton(): void {
    if (this.showing === 'books' || this.showing === 'rangeEnd') {
      this.dialogRef.close('close');
    }
    if (this.showing === 'chapters') {
      this.showBookSelection();
    }
    if (this.showing === 'verses') {
      this.showChapterSelection();
    }
  }

  showBookSelection(): void {
    this.showing = 'books';
  }

  showChapterSelection(): void {
    this.showing = 'chapters';
  }

  showVerseSelection(): void {
    this.showing = 'verses';
    if (this.selection.book != null && this.selection.chapter != null) {
      this.versePaneShown$.next({ bookId: this.selection.book, chapter: this.selection.chapter });
    }
  }

  showRangeEndSelection(): void {
    this.showing = 'rangeEnd';
    const rangeStart: VerseRef | undefined = this.data.rangeStart;
    if (rangeStart != null) {
      this.versePaneShown$.next({
        bookId: rangeStart.book,
        chapter: rangeStart.chapter,
        startingWithVerse: rangeStart.verseNum
      });
    }
  }

  /** Returns an array of all chapters for a given book that the dialog was told about.
   * (Not necessarily all possible chapters of a given book.) */
  chaptersOf(bookId: string | undefined): number[] {
    if (!bookId) {
      return [];
    }
    return this.data.booksAndChaptersToShow[bookId].chapters.map(chapter => chapter.number);
  }

  getBookName(bookId: string | undefined): string {
    if (bookId == null) {
      return '';
    }
    const text = this.data.booksAndChaptersToShow[bookId];
    return this.i18n.localizeBook(text.bookNum);
  }

  getNumOrNaN(num: number | undefined): number {
    if (num == null) {
      return NaN;
    }
    return +num;
  }

  /** Returns an array of all verses in a chapter.*/
  private versesOf(
    bookId: string | undefined,
    chapter: string | undefined,
    startingWithVerse?: number
  ): number[] | undefined {
    if (!bookId || !chapter) {
      return undefined;
    }

    const chapterInfo = this.data.booksAndChaptersToShow[bookId].chapters.find(chap => chap.number === +chapter);
    if (chapterInfo == null) {
      return undefined;
    }
    // Array of [1, 2, ... , lastVerse]
    let verses = Array.from([...Array(chapterInfo.lastVerse + 1).keys()]).slice(1);
    if (startingWithVerse != null) {
      verses = verses.slice(startingWithVerse - 1);
    }
    return verses;
  }

  /** Verse numbers that have a verse marker in the chapter text. Emits undefined if the text gives nothing to go by:
   *  no project was given, it failed to load, or it has no verse markers. Also emits undefined if the text has not
   *  loaded in time, followed by the verse numbers if it loads later. */
  private verseNumbersInText$(bookId: string, chapterNum: number): Observable<Set<number> | undefined> {
    if (this.data.projectId == null) {
      return of(undefined);
    }
    const textDocId = new TextDocId(this.data.projectId, Canon.bookIdToNumber(bookId), chapterNum);
    const inText$: Observable<Set<number> | undefined> = from(this.projectService.getText(textDocId)).pipe(
      map(textDoc => textDoc.getVerseNumbers()),
      map(verseNumbers => (verseNumbers.size > 0 ? verseNumbers : undefined)),
      catchError(error => {
        this.errorReportingService.silentError(
          'Error while loading the chapter text to list its verses',
          ErrorReportingService.normalizeError(error)
        );
        return of(undefined);
      }),
      share()
    );
    // The timeout operator would unsubscribe from a slow text, but its verse numbers are still wanted when it arrives
    const fallbackIfSlow$: Observable<undefined> = timer(ScriptureChooserDialogComponent.textLoadTimeoutMs).pipe(
      map(() => undefined),
      takeUntil(inText$)
    );
    return merge(fallbackIfSlow$, inText$);
  }
}
