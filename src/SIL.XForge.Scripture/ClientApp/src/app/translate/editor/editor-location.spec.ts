import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { TextInfo } from 'realtime-server/lib/esm/scriptureforge/models/text-info';
import { instance, mock, when } from 'ts-mockito';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { resolveEditorChapter } from './editor-location';

describe('resolveEditorChapter', () => {
  const MAT = 40;
  const MRK = 41;

  it('uses the chapter in the route over the last chapter viewed', () => {
    const env = new TestEnvironment({ lastChapterNum: 5 });
    expect(env.resolve(MAT, 3)).toBe(3);
  });

  it('is undefined when the chapter in the route does not exist', () => {
    const env = new TestEnvironment({ lastChapterNum: 5 });
    expect(env.resolve(MAT, 999)).toBeUndefined();
    expect(env.resolve(MAT, NaN)).toBeUndefined();
  });

  it('uses the last chapter viewed when the route has no chapter', () => {
    const env = new TestEnvironment({ lastChapterNum: 5 });
    expect(env.resolve(MAT)).toBe(5);
  });

  it('uses the first chapter in the project when the last chapter viewed is unknown or does not exist', () => {
    expect(new TestEnvironment().resolve(MAT)).toBe(2);
    expect(new TestEnvironment({ lastChapterNum: 999 }).resolve(MAT)).toBe(2);
  });

  it('uses chapter 1 when the project has no chapters of the book', () => {
    expect(new TestEnvironment().resolve(MRK)).toBe(1);
  });

  class TestEnvironment {
    private readonly project: SFProjectProfile = createTestProjectProfile({
      texts: [
        { bookNum: MAT, hasSource: false, chapters: [{ number: 2, lastVerse: 3, isValid: true, permissions: {} }] }
      ] as TextInfo[]
    });
    private readonly mockedUserConfigDoc = mock(SFProjectUserConfigDoc);

    constructor({ lastChapterNum }: { lastChapterNum?: number } = {}) {
      when(this.mockedUserConfigDoc.lastChapterNum(MAT)).thenReturn(lastChapterNum);
      when(this.mockedUserConfigDoc.lastChapterNum(MRK)).thenReturn(undefined);
    }

    resolve(bookNum: number, routeChapterNum?: number): number | undefined {
      return resolveEditorChapter(this.project, instance(this.mockedUserConfigDoc), bookNum, routeChapterNum);
    }
  }
});
