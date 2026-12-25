import { fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { ActivatedRouteSnapshot, NavigationEnd, Params, Router } from '@angular/router';
import { OtJson0Op } from 'ot-json0';
import { Json0OpBuilder } from 'realtime-server/lib/esm/common/utils/json0-op-builder';
import { SFProject } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import {
  getSFProjectUserConfigDocId,
  SFProjectUserConfig
} from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { createTestProject } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { createTestProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config-test-data';
import { Chapter, TextInfo } from 'realtime-server/lib/esm/scriptureforge/models/text-info';
import { BehaviorSubject, Observable, of } from 'rxjs';
import { anything, instance, mock, resetCalls, verify, when } from 'ts-mockito';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { UserService } from 'xforge-common/user.service';
import { SFProjectDoc } from '../../core/models/sf-project-doc';
import { SFProjectProfileDoc } from '../../core/models/sf-project-profile-doc';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SF_TYPE_REGISTRY } from '../../core/models/sf-type-registry';
import { PermissionsService } from '../../core/permissions.service';
import { SFProjectService } from '../../core/sf-project.service';
import { ResumeTranslateService } from './resume-translate.service';
describe('ResumeTranslateService', () => {
  const mockRouter = mock(Router);
  const mockUserService = mock(UserService);
  const mockActivatedProjectService = mock(ActivatedProjectService);
  const mockOnlineStatusService = mock(OnlineStatusService);
  const mockProjectService = mock(SFProjectService);
  const mockPermissionsService = mock(PermissionsService);

  let service: ResumeTranslateService;
  let mockedProjectDoc: SFProjectDoc;
  let activatedProjectChange$: BehaviorSubject<SFProjectProfileDoc>;
  let routerEvents$: BehaviorSubject<any>;

  configureTestingModule(() => ({
    providers: [
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: Router, useMock: mockRouter },
      { provide: UserService, useMock: mockUserService },
      { provide: ActivatedProjectService, useMock: mockActivatedProjectService },
      { provide: OnlineStatusService, useMock: mockOnlineStatusService },
      { provide: SFProjectService, useMock: mockProjectService },
      { provide: PermissionsService, useMock: mockPermissionsService }
    ]
  }));

  beforeEach(async () => {
    resetCalls(mockRouter);
    resetCalls(mockUserService);
    resetCalls(mockActivatedProjectService);
    resetCalls(mockOnlineStatusService);
    resetCalls(mockProjectService);
    resetCalls(mockPermissionsService);

    activatedProjectChange$ = new BehaviorSubject<SFProjectProfileDoc>({} as SFProjectProfileDoc);
    routerEvents$ = new BehaviorSubject<any>({});

    mockedProjectDoc = mock(SFProjectDoc);

    when(mockUserService.currentUserId).thenReturn('user01');
    when(mockActivatedProjectService.projectId).thenReturn('project01');
    when(mockActivatedProjectService.projectId$).thenReturn(of('project01'));
    when(mockActivatedProjectService.changes$).thenReturn(activatedProjectChange$);
    when(mockActivatedProjectService.projectDoc$).thenReturn(activatedProjectChange$);
    when(mockActivatedProjectService.projectDoc).thenCall(() => activatedProjectChange$.value);

    when(mockRouter.routerState).thenReturn({ snapshot: { root: {} as any } } as any);
    when(mockRouter.events).thenReturn(routerEvents$);

    service = TestBed.inject(ResumeTranslateService);

    const testSFProject: SFProject = createTestProject({
      texts: [
        { bookNum: 41, chapters: [{ number: 1 } as Chapter, { number: 2 } as Chapter] } as TextInfo,
        { bookNum: 40, chapters: [{ number: 1 } as Chapter, { number: 2 } as Chapter] } as TextInfo
      ],
      translateConfig: { draftConfig: { draftedScriptureRange: 'LUK' } }
    });

    when(mockedProjectDoc.data).thenReturn(testSFProject);
    when(mockProjectService.getUserConfig(anything(), anything())).thenResolve({
      changes$: of([]) as Observable<OtJson0Op[]>,
      data: { selectedTask: 'checking', selectedBookNum: 40, selectedChapterNum: 2 } as SFProjectUserConfig
    } as SFProjectUserConfigDoc);
    activatedProjectChange$.next({ id: 'project01', data: testSFProject } as unknown as SFProjectProfileDoc);
    await service['updateProjectUserConfig']('project01');
  });

  it('should create link from stored user config', fakeAsync(async () => {
    let result: string[] | undefined;
    service.resumeLink$.subscribe(link => {
      result = link;
    });

    tick(1); // Account for the delay(0)

    expect(result).toEqual(['/projects', 'project01', 'translate', 'MAT', '2']);

    flush();
  }));

  it('should create link using first book if last location is invalid', fakeAsync(async () => {
    when(mockProjectService.getUserConfig(anything(), anything())).thenResolve({
      changes$: of([]) as Observable<OtJson0Op[]>,
      data: { selectedTask: 'checking', selectedBookNum: 6, selectedChapterNum: 2 } as SFProjectUserConfig
    } as SFProjectUserConfigDoc);

    await service['updateProjectUserConfig']('project01');

    let result: string[] | undefined;
    service.resumeLink$.subscribe(link => {
      result = link;
    });

    tick(1); // Account for the delay(0)

    expect(result).toEqual(['/projects', 'project01', 'translate', 'MAT', '1']);

    flush();
  }));

  it('should create link using first book if no user config exists', fakeAsync(async () => {
    when(mockProjectService.getUserConfig(anything(), anything())).thenResolve({
      changes$: of([]) as Observable<OtJson0Op[]>
    } as SFProjectUserConfigDoc);

    await service['updateProjectUserConfig']('project01');

    let result: string[] | undefined;
    service.resumeLink$.subscribe(link => {
      result = link;
    });

    tick(1); // Account for the delay(0)

    expect(result).toEqual(['/projects', 'project01', 'translate', 'MAT', '1']);

    flush();
  }));

  it('should return empty array if project id is null', fakeAsync(() => {
    when(mockActivatedProjectService.projectId).thenReturn(undefined);

    const result = service['getProjectLink'](['GEN', '1']);

    expect(result).toEqual([]);
  }));

  it('should update user config when currentParams$ changes', fakeAsync(async () => {
    const userConfigDoc = mock(SFProjectUserConfigDoc);
    when(userConfigDoc.id).thenReturn('project01:user01');
    when(userConfigDoc.data).thenReturn(createTestProjectUserConfig({ projectRef: 'project01', ownerRef: 'user01' }));
    const opsSets: { path: string; value: any }[] = [];
    when(userConfigDoc.submitJson0Op(anything())).thenCall((fn: (op: Json0OpBuilder<SFProjectUserConfig>) => void) => {
      fn({
        set: (path: any, value: any) => {
          opsSets.push({ path: path.toString(), value });
        }
      } as Json0OpBuilder<SFProjectUserConfig>);
    });

    service['projectUserConfigDoc$'].next(instance(userConfigDoc));

    when(mockRouter.url).thenReturn('/projects/project01/translate');
    when(mockRouter.routerState).thenReturn({
      snapshot: {
        root: {
          firstChild: {
            params: { projectId: 'project01', bookId: 'MRK', chapter: '13' } as Params
          } as ActivatedRouteSnapshot
        }
      }
    } as any);
    routerEvents$.next(new NavigationEnd(-1, '', '')); // Trigger route change

    verify(userConfigDoc.submitJson0Op(anything())).once();
    expect(opsSets.length).toEqual(5);
    expect(opsSets[0].path).toContain('puc.selectedTask');
    expect(opsSets[0].value).toEqual('translate');
    expect(opsSets[1].path).toContain('puc.selectedBookNum');
    expect(opsSets[1].value).toEqual(41);
    expect(opsSets[2].path).toContain('puc.selectedChapterNum');
    expect(opsSets[2].value).toEqual(13);
    expect(opsSets[3].path).toContain('puc.selectedSegment');
    expect(opsSets[3].value).toEqual('');
    expect(opsSets[4].path).toContain('puc.lastChapterNumByBook');
    expect(opsSets[4].value).toEqual({ 41: 13 });
  }));

  describe('last chapter viewed in each book', () => {
    it('remembers a chapter per book and returns to it when the route has no chapter', fakeAsync(() => {
      const env = new TestEnvironment();
      env.navigate('translate', { projectId: 'project01', bookId: 'MAT', chapter: '2' });
      env.navigate('translate', { projectId: 'project01', bookId: 'MRK', chapter: '3' });
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 2, 41: 3 });

      env.navigate('translate', { projectId: 'project01', bookId: 'MAT' });
      expect(env.config.selectedBookNum).toBe(40);
      expect(env.config.selectedChapterNum).toBe(2);
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 2, 41: 3 });
    }));

    it('records the first chapter for a book opened for the first time without one', fakeAsync(() => {
      const env = new TestEnvironment();
      env.navigate('translate', { projectId: 'project01', bookId: 'MAT' });
      expect(env.config.selectedChapterNum).toBe(1);
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 1 });
    }));

    it('records the first chapter when the remembered chapter does not exist', fakeAsync(() => {
      const env = new TestEnvironment({
        selectedBookNum: 41,
        selectedChapterNum: 1,
        lastChapterNumByBook: { 40: 999 }
      });
      env.navigate('translate', { projectId: 'project01', bookId: 'MAT' });
      expect(env.config.selectedBookNum).toBe(40);
      expect(env.config.selectedChapterNum).toBe(1);
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 1 });
    }));

    it('ignores routes of other tasks', fakeAsync(() => {
      const savedLocation: Partial<SFProjectUserConfig> = {
        selectedTask: 'translate',
        selectedBookNum: 41,
        selectedChapterNum: 1,
        lastChapterNumByBook: { 40: 2 }
      };
      const env = new TestEnvironment(savedLocation);
      for (const task of ['checking', 'draft-generation/format']) {
        env.navigate(task, { projectId: 'project01', bookId: 'MAT', chapter: '3' });
        env.loadConfig();
        expect(env.config).toEqual(jasmine.objectContaining(savedLocation));
      }
    }));

    it('records the route of a page load once the config has loaded', fakeAsync(() => {
      const env = new TestEnvironment({ selectedBookNum: 41, selectedChapterNum: 1 });
      env.setRoute('translate', { projectId: 'project01', bookId: 'MAT', chapter: '2' });
      env.loadConfig();
      expect(env.config.selectedBookNum).toBe(40);
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 2 });
    }));

    it('records the remembered chapter on a page load without a chapter', fakeAsync(() => {
      const env = new TestEnvironment({
        selectedBookNum: 41,
        selectedChapterNum: 1,
        lastChapterNumByBook: { 40: 2, 41: 1 }
      });
      env.setRoute('translate', { projectId: 'project01', bookId: 'MAT' });
      env.loadConfig();
      expect(env.config.selectedBookNum).toBe(40);
      expect(env.config.selectedChapterNum).toBe(2);
    }));

    it('records the route of a page load when the project loads after the config', fakeAsync(() => {
      const env = new TestEnvironment({ selectedBookNum: 41, selectedChapterNum: 1 });
      const projectDoc: SFProjectProfileDoc = activatedProjectChange$.value;
      activatedProjectChange$.next({} as SFProjectProfileDoc);
      env.setRoute('translate', { projectId: 'project01', bookId: 'MAT', chapter: '2' });
      env.loadConfig();
      expect(env.config.selectedBookNum).toBe(41);

      activatedProjectChange$.next(projectDoc);
      tick();
      expect(env.config.selectedBookNum).toBe(40);
      expect(env.config.lastChapterNumByBook).toEqual({ 40: 2 });
    }));

    it('keeps the location when the route is for a book or chapter that does not exist', fakeAsync(() => {
      const savedLocation: Partial<SFProjectUserConfig> = {
        selectedBookNum: 40,
        selectedChapterNum: 2,
        selectedSegment: 'verse_2_5',
        lastChapterNumByBook: { 40: 2 }
      };
      const env = new TestEnvironment(savedLocation);
      for (const [bookId, chapter] of [
        ['EXO', '1'],
        ['MAT', '999']
      ]) {
        env.setRoute('translate', { projectId: 'project01', bookId: bookId, chapter: chapter });
        env.loadConfig();
        expect(env.config).toEqual(jasmine.objectContaining(savedLocation));

        env.navigate('translate', { projectId: 'project01', bookId: bookId, chapter: chapter });
        expect(env.config).toEqual(jasmine.objectContaining(savedLocation));
      }
    }));

    it('records a drafted book that is not in the project yet', fakeAsync(() => {
      const env = new TestEnvironment();
      env.navigate('translate', { projectId: 'project01', bookId: 'LUK', chapter: '3' });
      expect(env.config.selectedBookNum).toBe(42);
      expect(env.config.lastChapterNumByBook).toEqual({ 42: 3 });
    }));

    it('does not record a route of another project', fakeAsync(() => {
      const env = new TestEnvironment();
      env.navigate('translate', { projectId: 'project02', bookId: 'MAT', chapter: '2' });
      expect(env.config.selectedBookNum).toBeUndefined();
      expect(env.config.lastChapterNumByBook).toBeUndefined();
    }));
  });

  describe('selected segment', () => {
    const savedLocation: Partial<SFProjectUserConfig> = {
      selectedBookNum: 41,
      selectedChapterNum: 1,
      selectedSegment: 'verse_1_5',
      selectedSegmentChecksum: 123
    };

    it('is cleared on a page load at another book', fakeAsync(() => {
      const env = new TestEnvironment(savedLocation);
      env.setRoute('translate', { projectId: 'project01', bookId: 'MAT', chapter: '1' });
      env.loadConfig();
      expect(env.config.selectedSegment).toBe('');
      // A missing checksum would make the editor in the user's other sessions reload
      expect(env.config.selectedSegmentChecksum).toBe(123);
    }));

    it('is cleared when navigating to another chapter', fakeAsync(() => {
      const env = new TestEnvironment(savedLocation);
      env.navigate('translate', { projectId: 'project01', bookId: 'MRK', chapter: '2' });
      expect(env.config.selectedSegment).toBe('');
      expect(env.config.selectedSegmentChecksum).toBe(123);
    }));

    it('is kept on a page load at the same location', fakeAsync(() => {
      const env = new TestEnvironment(savedLocation);
      env.setRoute('translate', { projectId: 'project01', bookId: 'MRK', chapter: '1' });
      env.loadConfig();
      expect(env.config.selectedSegment).toBe('verse_1_5');
    }));
  });

  class TestEnvironment {
    private readonly configDoc: SFProjectUserConfigDoc;

    constructor(config: Partial<SFProjectUserConfig> = {}) {
      const realtimeService: TestRealtimeService = TestBed.inject(TestRealtimeService);
      const id: string = getSFProjectUserConfigDocId('project01', 'user01');
      realtimeService.addSnapshot<SFProjectUserConfig>(SFProjectUserConfigDoc.COLLECTION, {
        id: id,
        data: createTestProjectUserConfig({ projectRef: 'project01', ownerRef: 'user01', ...config })
      });
      this.configDoc = realtimeService.get<SFProjectUserConfigDoc>(SFProjectUserConfigDoc.COLLECTION, id);
      void this.configDoc.subscribe();
      tick();
      when(mockProjectService.getUserConfig(anything(), anything())).thenResolve(this.configDoc);
      this.loadConfig();
    }

    get config(): Readonly<SFProjectUserConfig> {
      return this.configDoc.data!;
    }

    loadConfig(): void {
      void service['updateProjectUserConfig']('project01');
      tick();
    }

    setRoute(task: string, params: Params): void {
      const segments: string[] = [task, ...Object.values(params)];
      when(mockRouter.url).thenReturn(`/projects/${params['projectId']}/${task}`);
      when(mockRouter.routerState).thenReturn({
        snapshot: { root: { firstChild: { params: params, url: segments } } }
      } as any);
    }

    navigate(task: string, params: Params): void {
      this.setRoute(task, params);
      routerEvents$.next(new NavigationEnd(-1, '', ''));
      tick();
    }
  }
});
