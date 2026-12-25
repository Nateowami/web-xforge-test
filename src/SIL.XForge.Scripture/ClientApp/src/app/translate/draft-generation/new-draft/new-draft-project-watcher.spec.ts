import { DestroyRef } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { anything, instance, mock, verify, when } from 'ts-mockito';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { BuildDto } from '../../../machine-api/build-dto';
import { BuildStates } from '../../../machine-api/build-states';
import { DraftGenerationService } from '../draft-generation.service';
import { NewDraftAbortMode } from './new-draft-logic-handler';
import { NewDraftProjectWatcher } from './new-draft-project-watcher';

describe('NewDraftProjectWatcher', () => {
  it('reports the draft in progress flag turning on as a draft start', () => {
    const env = new TestEnvironment();

    env.target.setDraftInProgress(true);

    expect(env.abortModes).toEqual(['draft_started']);
  });

  it('reports a draft start before the syncs that it causes', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    // Starting a draft marks the target as drafting, then syncs the target and the sources
    env.target.setDraftInProgress(true);
    env.target.startSync();
    env.source.startSync();

    expect(env.abortModes).toEqual(['draft_started', 'project_syncing', 'project_syncing']);
  }));

  it('reports a draft start when the flag is already on and the server has an active build', fakeAsync(() => {
    const env = new TestEnvironment({ draftInProgress: true });
    expect(env.abortModes).toEqual([]);

    env.respondToBuildRequest(BuildStates.Queued);

    expect(env.abortModes).toEqual(['draft_started']);
    expect(env.initialCheckDone).toBeTrue();
  }));

  it('does not report a build that ended while the server was being asked about it', fakeAsync(() => {
    const env = new TestEnvironment({ draftInProgress: true });

    env.target.setDraftInProgress(false);
    env.respondToBuildRequest(BuildStates.Active);

    expect(env.abortModes).toEqual([]);
    expect(env.initialCheckDone).toBeTrue();
  }));

  it('does not ask the server about a build when the flag is off', fakeAsync(() => {
    const env = new TestEnvironment();
    tick();

    verify(env.mockedDraftGenerationService.getBuildProgress(anything())).never();
    expect(env.initialCheckDone).toBeTrue();
  }));

  it('does not report a flag left over from an ended build, and reports the next sync as a sync', fakeAsync(() => {
    const env = new TestEnvironment({ draftInProgress: true });
    env.respondToBuildRequest(BuildStates.Completed);
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.target.setDraftInProgress(true);
    env.source.startSync();

    expect(env.abortModes).toEqual(['project_syncing']);
  }));

  it('reports a draft start when a stale flag is cleared and then set again', () => {
    const env = new TestEnvironment({ draftInProgress: true });

    env.target.setDraftInProgress(false);
    env.target.setDraftInProgress(true);

    expect(env.abortModes).toEqual(['draft_started']);
  });

  it('reports nothing while the own build request is in flight', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.watcher.setOwnBuildRequestInFlight(true);
    env.target.setDraftInProgress(true);
    env.target.startSync();

    expect(env.abortModes).toEqual([]);
  }));

  it('watches again after the own build request fails', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.watcher.setOwnBuildRequestInFlight(true);
    env.watcher.setOwnBuildRequestInFlight(false);
    expect(env.abortModes).toEqual([]);

    env.source.startSync();
    env.target.setDraftInProgress(true);
    expect(env.abortModes).toEqual(['project_syncing', 'draft_started']);
  }));

  it('reports a draft start, not its sync, that was held back until the own build request failed', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.watcher.setOwnBuildRequestInFlight(true);
    env.target.setDraftInProgress(true);
    env.target.startSync();
    env.watcher.setOwnBuildRequestInFlight(false);

    expect(env.abortModes).toEqual(['draft_started']);
  }));

  it('reports a held back sync when the own build request fails, even if the sync has finished', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.watcher.setOwnBuildRequestInFlight(true);
    env.source.startSync();
    env.source.finishSync();
    env.watcher.setOwnBuildRequestInFlight(false);

    expect(env.abortModes).toEqual(['project_syncing']);
  }));

  it('does not report a held back draft start that is over when the own build request fails', fakeAsync(() => {
    const env = new TestEnvironment();
    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();

    env.watcher.setOwnBuildRequestInFlight(true);
    env.target.setDraftInProgress(true);
    env.target.setDraftInProgress(false);
    env.watcher.setOwnBuildRequestInFlight(false);

    expect(env.abortModes).toEqual([]);
  }));

  it('only reports syncs once armed, and not for a project already syncing then', fakeAsync(() => {
    const env = new TestEnvironment({ targetSyncing: true });

    env.target.startSync();
    expect(env.abortModes).toEqual([]);

    env.watcher.armSyncWatch([SOURCE_ID]);
    tick();
    env.target.startSync();
    expect(env.abortModes).toEqual([]);

    env.source.startSync();
    expect(env.abortModes).toEqual(['project_syncing']);
  }));
});

const SOURCE_ID = 'source01';

class FakeProjectDoc {
  readonly data = {
    sync: { queuedCount: 0 },
    translateConfig: { draftConfig: { draftInProgress: false } }
  };
  private readonly changes$ = new Subject<void>();
  readonly doc = { id: 'target01', data: this.data, remoteChanges$: this.changes$ } as unknown as SFProjectProfileDoc;

  setDraftInProgress(draftInProgress: boolean): void {
    this.data.translateConfig.draftConfig.draftInProgress = draftInProgress;
    this.changes$.next();
  }

  startSync(): void {
    this.data.sync.queuedCount = 1;
    this.changes$.next();
  }

  finishSync(): void {
    this.data.sync.queuedCount = 0;
    this.changes$.next();
  }
}

class TestEnvironment {
  readonly target = new FakeProjectDoc();
  readonly source = new FakeProjectDoc();
  readonly watcher: NewDraftProjectWatcher;
  readonly abortModes: NewDraftAbortMode[] = [];
  readonly mockedDraftGenerationService = mock(DraftGenerationService);
  initialCheckDone = false;
  private readonly buildResponse$ = new Subject<BuildDto | undefined>();

  constructor(options: { draftInProgress?: boolean; targetSyncing?: boolean } = {}) {
    this.target.data.translateConfig.draftConfig.draftInProgress = options.draftInProgress === true;
    if (options.targetSyncing) this.target.data.sync.queuedCount = 1;

    const mockedProjectService = mock(SFProjectService);
    when(mockedProjectService.getProfile(SOURCE_ID)).thenResolve(this.source.doc);
    when(this.mockedDraftGenerationService.getBuildProgress('target01')).thenReturn(this.buildResponse$);
    const destroyRef: DestroyRef = { onDestroy: () => () => {}, destroyed: false } as unknown as DestroyRef;

    this.watcher = new NewDraftProjectWatcher(
      this.target.doc,
      mode => this.abortModes.push(mode),
      instance(mockedProjectService),
      instance(this.mockedDraftGenerationService),
      instance(mock(ErrorReportingService)),
      destroyRef
    );
    void this.watcher.initialCheck.then(() => (this.initialCheckDone = true));
  }

  /** Answers the watcher's request for the target project's latest build. */
  respondToBuildRequest(state: BuildStates): void {
    this.buildResponse$.next({ state } as BuildDto);
    tick();
  }
}
