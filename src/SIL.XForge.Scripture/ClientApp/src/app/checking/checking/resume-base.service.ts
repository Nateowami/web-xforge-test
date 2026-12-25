import { DestroyRef, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { getSFProjectUserConfigDocId } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import {
  BehaviorSubject,
  combineLatest,
  distinctUntilChanged,
  filter,
  map,
  merge,
  Observable,
  of,
  shareReplay
} from 'rxjs';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { UserService } from 'xforge-common/user.service';
import { filterNullish, quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../core/models/sf-project-profile-doc';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SFProjectService } from '../../core/sf-project.service';
import { getEditorBooks, getEditorChapters } from '../../translate/editor/editor-location';

/**
 * The base class for resuming the different workflows. Listens to changes in the URL and tracks the last viewed book,
 * chapter, and task in the user config.
 */
@Injectable({ providedIn: 'root' })
export abstract class ResumeBaseService {
  abstract readonly resumeLink$: Observable<string[] | undefined>;

  protected readonly projectUserConfigDoc$ = new BehaviorSubject<SFProjectUserConfigDoc | undefined>(undefined);
  private projectUserConfigDoc?: SFProjectUserConfigDoc;

  protected readonly currentParams$: Observable<Params> = merge(
    // Get initial route params on component init
    of(this.router.routerState.snapshot.root.firstChild),

    // Get params on subsequent navigation
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.router.routerState.snapshot.root.firstChild)
    )
  ).pipe(
    filterNullish(),
    distinctUntilChanged(
      (prev, curr) =>
        prev?.url.map(segment => segment.toString()).join('/') ===
        curr?.url.map(segment => segment.toString()).join('/')
    ),
    takeUntilDestroyed(this.destroyRef),
    shareReplay(1),
    map(route => route.params)
  );

  constructor(
    protected readonly router: Router,
    protected readonly userService: UserService,
    protected readonly activatedProjectService: ActivatedProjectService,
    protected readonly onlineStatusService: OnlineStatusService,
    protected readonly projectService: SFProjectService,
    protected readonly destroyRef: DestroyRef
  ) {
    this.activatedProjectService.projectId$
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(async projectId => {
        await this.updateProjectUserConfig(projectId);
      });

    this.currentParams$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(async params => {
      await this.recordLocation(params);
    });

    // On a page load or project change, the route is known before the project and config docs, so record it once both
    // have arrived. A Community Checking route without a chapter is left alone, since the page is choosing its chapter
    // from the location already in the config.
    combineLatest([this.activatedProjectService.projectDoc$, this.projectUserConfigDoc$])
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(async () => {
        const params: Params | undefined = this.router.routerState.snapshot.root.firstChild?.params;
        if (params != null && (params['chapter'] != null || this.router.url.includes('translate'))) {
          await this.recordLocation(params);
        }
      });
  }

  private async updateProjectUserConfig(projectId: string | undefined): Promise<void> {
    this.projectUserConfigDoc = undefined;
    if (projectId != null) {
      this.projectUserConfigDoc = await this.projectService.getUserConfig(projectId, this.userService.currentUserId);
      this.projectUserConfigDoc$.next(this.projectUserConfigDoc);
    }
  }

  private async recordLocation(params: Params): Promise<void> {
    const routeChapter: string | undefined = params['chapter'];
    const routeChapterNum: number | undefined = routeChapter != null ? Number.parseInt(routeChapter) : undefined;
    const routeBookId: string | undefined = params['bookId']?.toLowerCase();
    // Handle 'ALL' scope being passed as book param
    const routeBookNum: number | undefined =
      routeBookId != null && routeBookId !== 'all' ? Canon.bookIdToNumber(routeBookId) : undefined;

    const configDoc: SFProjectUserConfigDoc | undefined = this.projectUserConfigDoc$.value;
    const projectDoc: SFProjectProfileDoc | undefined = this.activatedProjectService.projectDoc;
    // Just after a project change, the docs are still the previous project's
    const areDocsForRoute: boolean =
      projectDoc?.id === params['projectId'] &&
      configDoc?.id === getSFProjectUserConfigDocId(params['projectId'], this.userService.currentUserId);

    if (routeBookNum && configDoc != null && projectDoc?.data != null && areDocsForRoute) {
      let selectedTask: string | undefined = undefined;
      let chapterNum: number | undefined = routeChapterNum;
      if (this.router.url.includes('checking')) {
        selectedTask = 'checking';
      } else if (this.router.url.includes('translate')) {
        selectedTask = 'translate';
        // Without a chapter in the route, the editor opens the last chapter viewed in the book
        chapterNum ??= configDoc.lastChapterNum(routeBookNum);
      }
      const newChapterNum: number = chapterNum ?? 1;
      // Keep the current location if the route is for a book or chapter that does not exist, such as an outdated link
      if (
        !getEditorBooks(projectDoc.data).includes(routeBookNum) ||
        !getEditorChapters(projectDoc.data, routeBookNum).includes(newChapterNum)
      ) {
        return;
      }

      const isNewLocation: boolean =
        configDoc.data?.selectedBookNum !== routeBookNum || configDoc.data?.selectedChapterNum !== newChapterNum;
      await configDoc.submitJson0Op(op => {
        if (selectedTask != null) {
          op.set<string>(puc => puc.selectedTask!, selectedTask);
        }
        op.set(puc => puc.selectedBookNum!, routeBookNum);
        op.set(puc => puc.selectedChapterNum!, newChapterNum);
        if (isNewLocation) {
          // The saved segment belongs to the previous location. Clear it so the editor does not select the segment with
          // the same name here. Leave the checksum, since clearing it makes the editor in the user's other sessions
          // reload and change chapter.
          op.set<string>(puc => puc.selectedSegment, '');
        }
        if (selectedTask === 'translate' && chapterNum != null) {
          if (configDoc.data?.lastChapterNumByBook == null) {
            op.set(puc => puc.lastChapterNumByBook!, { [routeBookNum]: chapterNum });
          } else {
            // The key must be a string for the realtime server's op validation to match it to the schema
            op.pathSet(['lastChapterNumByBook', String(routeBookNum)], chapterNum);
          }
        }
      });
    }
  }
}
