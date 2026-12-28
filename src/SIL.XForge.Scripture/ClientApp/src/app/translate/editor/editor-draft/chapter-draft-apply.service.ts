import { Injectable } from '@angular/core';
import { Canon } from '@sillsdev/scripture';
import { filter, finalize, Observable, Subject } from 'rxjs';
import { CommandError, CommandErrorCode, isNetworkError } from 'xforge-common/command.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { I18nService } from 'xforge-common/i18n.service';
import { NoticeService } from 'xforge-common/notice.service';
import { TextDocId } from '../../../core/models/text-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { TextDocService } from '../../../core/text-doc.service';
import { DraftApplyOutcomeUnknownError, DraftApplyService } from '../../draft-generation/draft-apply.service';
import {
  DraftApplyStatus,
  isDraftApplyFinished
} from '../../draft-generation/draft-import-wizard/draft-import-wizard.component';

/** How applying the draft of a chapter ended. */
export interface ChapterDraftApplyResult {
  textDocId: TextDocId;
  successful: boolean;
}

/**
 * Applies the draft of a chapter to the chapter itself, for the editor. The server carries on applying the draft if the
 * user closes the draft tab or leaves the editor, so this knows which chapters are having their draft applied, reloads
 * each chapter once that has finished, and tells the user if it failed.
 */
@Injectable({
  providedIn: 'root'
})
export class ChapterDraftApplyService {
  private readonly applyingTextDocIds = new Set<string>();
  private readonly _finished$ = new Subject<ChapterDraftApplyResult>();

  constructor(
    private readonly draftApplyService: DraftApplyService,
    private readonly errorReportingService: ErrorReportingService,
    private readonly i18n: I18nService,
    private readonly noticeService: NoticeService,
    private readonly projectService: SFProjectService,
    private readonly textDocService: TextDocService
  ) {}

  /**
   * Emits when the server has finished applying a draft, successfully or not. Does not emit if applying it could not be
   * started, or if the outcome is unknown.
   */
  get finished$(): Observable<ChapterDraftApplyResult> {
    return this._finished$;
  }

  isApplying(textDocId: TextDocId): boolean {
    return this.applyingTextDocIds.has(textDocId.toString());
  }

  /**
   * Starts applying a draft, and follows it until it has finished.
   *
   * @param textDocId The chapter that the draft is of, and is applied to.
   * @param timestamp The timestamp of the draft revision to apply.
   */
  applyDraft(textDocId: TextDocId, timestamp: Date): void {
    const projectId: string = textDocId.projectId;
    const scriptureRange: string = `${Canon.bookNumberToId(textDocId.bookNum)} ${textDocId.chapterNum}`;

    this.applyingTextDocIds.add(textDocId.toString());
    this.draftApplyService
      .applyDraft$(projectId, () =>
        this.projectService.onlineApplyPreTranslationToProject(projectId, scriptureRange, projectId, timestamp)
      )
      .pipe(
        filter(({ state }) => isDraftApplyFinished(state)),
        finalize(() => this.applyingTextDocIds.delete(textDocId.toString()))
      )
      .subscribe({
        next: ({ state }) => {
          const successful: boolean = state.status === DraftApplyStatus.Successful;
          if (!successful) {
            // The notice names the chapter, as the user may have moved to another one. The failure is not reported to
            // errorReportingService, because the server reports any exception itself.
            this.noticeService.showError(
              this.i18n.translateStatic('editor_draft_tab.error_applying_draft_to_chapter', {
                bookChapterName: this.i18n.localizeBookChapter(textDocId.bookNum, textDocId.chapterNum)
              })
            );
          }
          void this.textDocService.notifyChanges(textDocId);
          this._finished$.next({ textDocId: textDocId, successful: successful });
        },
        error: (err: unknown) => this.handleError(textDocId, err)
      });
  }

  private handleError(textDocId: TextDocId, err: unknown): void {
    if (err instanceof DraftApplyOutcomeUnknownError) {
      // The draft may have been applied, so reload the chapter as if it was, and let the user check it
      void this.textDocService.notifyChanges(textDocId);
      this.noticeService.show(
        this.i18n.translateStatic('editor_draft_tab.apply_outcome_unknown', {
          bookChapterName: this.i18n.localizeBookChapter(textDocId.bookNum, textDocId.chapterNum)
        })
      );
      return;
    }

    if (err instanceof CommandError && err.code === CommandErrorCode.Forbidden) {
      this.noticeService.showError(this.i18n.translateStatic('editor_draft_tab.permission_error'));
      return;
    }

    this.noticeService.showError(this.i18n.translateStatic('editor_draft_tab.error_applying_draft'));
    if (!isNetworkError(err)) {
      this.errorReportingService.silentError(
        'Error applying a draft to a chapter',
        ErrorReportingService.normalizeError(err)
      );
    }
  }
}
