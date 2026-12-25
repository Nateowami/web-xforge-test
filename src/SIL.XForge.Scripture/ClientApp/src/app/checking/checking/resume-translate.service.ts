import { DestroyRef, Injectable } from '@angular/core';
import { Params, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { combineLatest, delay, filter, map, Observable, of, startWith, switchMap } from 'rxjs';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { UserService } from 'xforge-common/user.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../core/models/sf-project-profile-doc';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SFProjectService } from '../../core/sf-project.service';
import { getEditorBooks, resolveEditorChapter } from '../../translate/editor/editor-location';
import { ResumeBaseService } from './resume-base.service';

/**
 * Provides information about what location the user should be sent to in order to resume translate (or start
 * for the first time).
 *
 * This is their last location, if it exists. Otherwise, it will be the first chapter of the first book.
 *
 * Also records the last chapter the user viewed in each book, which the editor opens when the route has no chapter.
 */
@Injectable({ providedIn: 'root' })
export class ResumeTranslateService extends ResumeBaseService {
  readonly resumeLink$: Observable<string[] | undefined> = this.createLink();

  protected readonly task = 'translate';

  constructor(
    router: Router,
    userService: UserService,
    activatedProjectService: ActivatedProjectService,
    onlineStatusService: OnlineStatusService,
    projectService: SFProjectService,
    destroyRef: DestroyRef
  ) {
    super(router, userService, activatedProjectService, onlineStatusService, projectService, destroyRef);

    // On a page load or project change, the route is known before the project and config docs, so record it once both
    // have arrived
    combineLatest([this.activatedProjectService.projectDoc$, this.projectUserConfigDoc$])
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(async () => {
        const params: Params | undefined = this.router.routerState.snapshot.root.firstChild?.params;
        if (params != null) {
          await this.recordLocation(params);
        }
      });
  }

  protected async recordBookRoute(
    configDoc: SFProjectUserConfigDoc,
    bookNum: number,
    routeChapterNum: number | undefined
  ): Promise<void> {
    const projectDoc: SFProjectProfileDoc | undefined = this.activatedProjectService.projectDoc;
    // Just after a project change, the project doc is still the previous project's
    if (projectDoc?.data == null || projectDoc.id !== configDoc.data?.projectRef) return;

    // Keep the current location if the editor cannot open the route, such as for an outdated link
    if (!getEditorBooks(projectDoc.data).includes(bookNum)) return;
    const chapterNum: number | undefined = resolveEditorChapter(projectDoc.data, configDoc, bookNum, routeChapterNum);
    if (chapterNum == null) return;

    await this.submitLocation(configDoc, bookNum, chapterNum, op => {
      if (configDoc.data?.lastChapterNumByBook == null) {
        op.set(puc => puc.lastChapterNumByBook!, { [bookNum]: chapterNum });
      } else {
        // The key must be a string for the realtime server's op validation to match it to the schema
        op.pathSet(['lastChapterNumByBook', String(bookNum)], chapterNum);
      }
    });
  }

  protected createLink(): Observable<string[] | undefined> {
    return combineLatest([
      this.activatedProjectService.changes$,
      this.projectUserConfigDoc$.pipe(
        switchMap(doc => doc?.changes$.pipe(startWith(undefined)) ?? of(undefined)),
        map(() => this.projectUserConfigDoc$.getValue())
      )
    ]).pipe(
      filter(([projectDoc, projectUserConfigDoc]) => projectDoc !== undefined && projectUserConfigDoc !== undefined),
      map(([projectDoc, projectUserConfigDoc]) => {
        const project = projectDoc?.data;
        const selectedBookNum: number | undefined = projectUserConfigDoc?.data?.selectedBookNum;
        const selectedChapterNum: number | undefined = projectUserConfigDoc?.data?.selectedChapterNum;
        const doesLastSelectedBookExist =
          selectedBookNum != null && project?.texts.find(t => t.bookNum === selectedBookNum) !== undefined;

        let bookNum: number;
        let chapterNum: number;
        if (doesLastSelectedBookExist) {
          bookNum = selectedBookNum;
          const selectedBookInfo = project?.texts.find(t => t.bookNum === selectedBookNum);
          const selectedChapterExists =
            selectedChapterNum != null && selectedBookInfo?.chapters.find(c => c.number === selectedChapterNum) != null;
          chapterNum = selectedChapterExists ? selectedChapterNum : (selectedBookInfo?.chapters[0]?.number ?? 1);
        } else {
          const bookInfo = project?.texts.slice().sort((a, b) => a.bookNum - b.bookNum)[0];
          bookNum = bookInfo?.bookNum ?? Canon.firstBook;
          chapterNum = bookInfo?.chapters[0]?.number ?? 1;
        }
        const bookId = Canon.bookNumberToId(bookNum);

        return this.getProjectLink([bookId, String(chapterNum)]);
      }),
      // The selected book and chapter are updated by CheckingQuestionsComponent during a change detection cycle.
      // This causes the link to the translate page to cause ExpressionChangedAfterItHasBeenCheckedError. To avoid this,
      // delay the link update until the next change detection cycle.
      delay(0)
    );
  }

  protected getProjectLink(subPages: string[] = []): string[] {
    if (this.activatedProjectService.projectId == null) {
      return [];
    }
    return ['/projects', this.activatedProjectService.projectId, 'translate', ...subPages];
  }
}
