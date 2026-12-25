import { Canon } from '@sillsdev/scripture';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { expectedBookChapters } from '../../shared/progress-service/progress.service';
import { booksFromScriptureRange } from '../../shared/utils';

/** The books the Translate editor can open, in canonical order. Includes drafted books the project does not have yet. */
export function getEditorBooks(project: SFProjectProfile): number[] {
  const projectTexts: number[] = project.texts.map(t => t.bookNum);
  const draftedBooks: number[] = booksFromScriptureRange(project.translateConfig.draftConfig?.draftedScriptureRange);
  return Array.from(new Set([...projectTexts, ...draftedBooks])).sort((a, b) => a - b);
}

/** The chapters the Translate editor can open in a book. Includes expected chapters the project does not have yet. */
export function getEditorChapters(project: SFProjectProfile, bookNum: number): number[] {
  const lastProjectChapter: number = project.texts.find(t => t.bookNum === bookNum)?.chapters.at(-1)?.number ?? 1;
  const chapterCount: number = Math.max(lastProjectChapter, expectedBookChapters(Canon.bookNumberToId(bookNum)));
  return Array.from({ length: chapterCount }, (_, i) => i + 1);
}

/**
 * The chapter the Translate editor opens for a route to a book. Without a chapter in the route, this is the last chapter
 * the user viewed in the book, or else the first chapter the project has. Undefined if the route has a chapter that the
 * editor cannot open.
 */
export function resolveEditorChapter(
  project: SFProjectProfile,
  userConfigDoc: SFProjectUserConfigDoc | undefined,
  bookNum: number,
  routeChapterNum: number | undefined
): number | undefined {
  const chapters: number[] = getEditorChapters(project, bookNum);
  if (routeChapterNum != null) {
    return chapters.includes(routeChapterNum) ? routeChapterNum : undefined;
  }

  const lastChapterNum: number | undefined = userConfigDoc?.lastChapterNum(bookNum);
  if (lastChapterNum != null && chapters.includes(lastChapterNum)) {
    return lastChapterNum;
  }
  return project.texts.find(t => t.bookNum === bookNum)?.chapters[0]?.number ?? 1;
}
