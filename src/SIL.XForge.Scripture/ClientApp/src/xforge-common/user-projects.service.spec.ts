import { TestBed } from '@angular/core/testing';
import { createTestUser } from 'realtime-server/lib/esm/common/models/user-test-data';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { firstValueFrom, NEVER, of } from 'rxjs';
import { filter } from 'rxjs/operators';
import { mock, when } from 'ts-mockito';
import { SFProjectProfileDoc } from '../app/core/models/sf-project-profile-doc';
import { SFProjectService } from '../app/core/sf-project.service';
import { AuthService } from './auth.service';
import { UserDoc } from './models/user-doc';
import { configureTestingModule } from './test-utils';
import { SFUserProjectsService } from './user-projects.service';
import { UserService } from './user.service';

const mockedAuthService = mock(AuthService);
const mockedProjectService = mock(SFProjectService);
const mockedUserService = mock(UserService);

describe('SFUserProjectsService', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: AuthService, useMock: mockedAuthService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: UserService, useMock: mockedUserService }
    ]
  }));

  it('still lists the other projects when the user was removed from one the cached user doc lists', async () => {
    when(mockedAuthService.loggedInState$).thenReturn(
      of({ loggedIn: true, newlyLoggedIn: false, anonymousUser: false })
    );
    when(mockedUserService.getCurrentUser()).thenResolve({
      data: createTestUser({ sites: { sf: { projects: ['removed', 'project01'] } } }),
      remoteChanges$: NEVER
    } as unknown as UserDoc);
    when(mockedProjectService.getProfile('removed')).thenReject(new Error('403: Permission denied (read)'));
    when(mockedProjectService.getProfile('project01')).thenResolve({
      id: 'project01',
      data: createTestProjectProfile()
    } as SFProjectProfileDoc);

    const service: SFUserProjectsService = TestBed.inject(SFUserProjectsService);
    const projectDocs = await firstValueFrom(service.projectDocs$.pipe(filter(docs => docs != null)));
    expect(projectDocs.map(doc => doc.id)).toEqual(['project01']);
  });
});
