import { Component } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter, Route, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { anything, mock, when } from 'ts-mockito';
import { SFProjectProfileDoc } from '../app/core/models/sf-project-profile-doc';
import { SFProjectService } from '../app/core/sf-project.service';
import { CacheService } from '../app/shared/cache-service/cache.service';
import {
  ActivatedProjectService,
  ActiveProjectIdService,
  TestActivatedProjectService,
  TestActiveProjectIdService
} from './activated-project.service';
import { configureTestingModule } from './test-utils';

@Component({
  template: '<div></div>'
})
class MockComponent {}

const mockedProjectService = mock(SFProjectService);
const mockedCacheService = mock(CacheService);

const ROUTES: Route[] = [{ path: 'projects/:projectId', component: MockComponent }];
let env: TestEnvironment;

describe('ActiveProjectIdService', () => {
  configureTestingModule(() => ({
    providers: [provideRouter(ROUTES)]
  }));

  beforeEach(() => (env = new TestEnvironment()));
  afterEach(() => env.dispose());

  it('should emit the project ID from the route parameters', fakeAsync(() => {
    const projectId = 'project01';
    env.router.navigate(['projects', projectId]);
    tick();
    expect(env.currentProjectId).toBe(projectId);
  }));

  it('should not emit new project ID when query parameter sharing is set', fakeAsync(() => {
    const projectId = 'project01';
    env.router.navigate(['projects', projectId]);
    tick();
    expect(env.currentProjectId).toBe(projectId);
    env.router.navigate(['projects', 'project02'], { queryParams: { sharing: 'true' } });
    tick();
    expect(env.currentProjectId).toBe('project01');
  }));
});

describe('ActivatedProjectService', () => {
  let activeProjectIdService: TestActiveProjectIdService;

  configureTestingModule(() => ({
    providers: [
      { provide: ActivatedProjectService, useClass: TestActivatedProjectService },
      {
        provide: ActiveProjectIdService,
        useValue: (activeProjectIdService = new TestActiveProjectIdService('project01'))
      },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: CacheService, useMock: mockedCacheService }
    ]
  }));

  it('has no project when the user is not allowed to read it', fakeAsync(() => {
    const project01 = { id: 'project01' } as SFProjectProfileDoc;
    when(mockedCacheService.cache(anything())).thenResolve();
    when(mockedProjectService.getProfile('project01')).thenResolve(project01);
    when(mockedProjectService.getProfile('project02')).thenReject(
      new Error('403: Permission denied (read), collection: sf_projects, docId: project02')
    );
    const service: ActivatedProjectService = TestBed.inject(ActivatedProjectService);
    tick();
    expect(service.projectDoc).toBe(project01);

    // SUT
    activeProjectIdService.projectId$.next('project02');
    // An unhandled rejection would make tick() throw
    tick();

    expect(service.projectId).toBe('project02');
    expect(service.projectDoc).toBeUndefined();
  }));
});

class TestEnvironment {
  readonly router: Router;
  readonly service: ActiveProjectIdService;
  currentProjectId?: string;

  private subscription: Subscription;

  constructor() {
    this.router = TestBed.inject(Router);
    this.service = TestBed.inject(ActiveProjectIdService);

    this.subscription = this.service.projectId$.subscribe(projectId => (this.currentProjectId = projectId));
  }

  dispose(): void {
    this.subscription.unsubscribe();
  }
}
