import { TestBed } from '@angular/core/testing';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { ParagraphBreakFormat, QuoteFormat } from 'realtime-server/lib/esm/scriptureforge/models/translate-config';
import { DeltaOperation } from 'rich-text';
import { BehaviorSubject, of } from 'rxjs';
import { anything, instance, mock, verify, when } from 'ts-mockito';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { SFProjectProfileDoc } from '../../core/models/sf-project-profile-doc';
import { TextDocId } from '../../core/models/text-doc';
import { TextDocService } from '../../core/text-doc.service';
import { DraftGenerationService } from './draft-generation.service';
import { DraftHandlingService } from './draft-handling.service';

const mockedTextDocService = mock(TextDocService);
const mockedDraftGenerationService = mock(DraftGenerationService);
const mockedActivatedProjectService = mock(ActivatedProjectService);

describe('DraftHandlingService', () => {
  let service: DraftHandlingService;
  const mockProject = mock(SFProjectProfileDoc);
  let projectChanges$: BehaviorSubject<SFProjectProfileDoc>;

  configureTestingModule(() => ({
    providers: [
      { provide: TextDocService, useMock: mockedTextDocService },
      { provide: DraftGenerationService, useMock: mockedDraftGenerationService },
      { provide: ActivatedProjectService, useMock: mockedActivatedProjectService }
    ]
  }));

  beforeEach(() => {
    projectChanges$ = new BehaviorSubject<SFProjectProfileDoc>(instance(mockProject));
    when(mockedActivatedProjectService.changes$).thenReturn(projectChanges$);
    service = TestBed.inject(DraftHandlingService);
  });

  describe('getBookDraft', () => {
    it('should cache book drafts when timestamp provided and no config is undefined', async () => {
      const textDocId = new TextDocId('project01', 1, 1);
      const timestamp = new Date('2025-03-25T01:02:03Z');
      const bookDraftByChapter = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'In the beginning', attributes: { segment: 'verse_1_1' } }]]
      ]);

      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations(
          anything(),
          anything(),
          anything(),
          anything()
        )
      ).thenReturn(of(bookDraftByChapter));

      const firstResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, { timestamp });
      const secondResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, { timestamp });

      expect(firstResult).toBe(bookDraftByChapter);
      expect(secondResult).toBe(firstResult);
      verify(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, timestamp, undefined)
      ).once();
    });

    it('should not cache book drafts when config is provided', async () => {
      const textDocId = new TextDocId('project01', 1, 1);
      const timestamp = new Date('2025-03-25T01:02:03Z');
      const config = { paragraphFormat: ParagraphBreakFormat.BestGuess, quoteFormat: QuoteFormat.Denormalized };
      const firstDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'First draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      const secondDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Second draft', attributes: { segment: 'verse_1_1' } }]]
      ]);

      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations(
          anything(),
          anything(),
          anything(),
          anything()
        )
      ).thenReturn(of(firstDraft), of(secondDraft));

      const firstResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, { timestamp, config });
      const secondResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, { timestamp, config });

      expect(firstResult).toBe(firstDraft);
      expect(secondResult).toBe(secondDraft);
      verify(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, timestamp, config)
      ).twice();
    });

    it('should cache the latest book draft until the project changes', async () => {
      const textDocId = new TextDocId('project01', 1, 1);
      const firstDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'First draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      const secondDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Second draft', attributes: { segment: 'verse_1_1' } }]]
      ]);

      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations(
          anything(),
          anything(),
          anything(),
          anything()
        )
      ).thenReturn(of(firstDraft), of(secondDraft));

      const firstResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, {});
      const secondResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, {});
      expect(firstResult).toBe(firstDraft);
      expect(secondResult).toBe(firstDraft);

      // A build starting or finishing changes the project, so the latest draft is fetched again
      projectChanges$.next(instance(mockProject));
      const thirdResult: Map<string, DeltaOperation[]> = await service.getBookDraft(textDocId, {});
      expect(thirdResult).toBe(secondDraft);
      verify(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, undefined, undefined)
      ).twice();
    });

    it('should not mix the latest book draft with a book draft at a timestamp', async () => {
      const textDocId = new TextDocId('project01', 1, 1);
      const timestamp = new Date('2025-03-25T01:02:03Z');
      const latestDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Latest draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      const olderDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Older draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, undefined, undefined)
      ).thenReturn(of(latestDraft));
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, timestamp, undefined)
      ).thenReturn(of(olderDraft));

      expect(await service.getBookDraft(textDocId, {})).toBe(latestDraft);
      expect(await service.getBookDraft(textDocId, { timestamp })).toBe(olderDraft);
    });

    it('should not cache an empty book draft', async () => {
      // An empty map is also what is returned offline or when the draft could not be retrieved
      const textDocId = new TextDocId('project01', 1, 1);
      const timestamp = new Date('2025-03-25T01:02:03Z');
      const latestDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Latest draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      const olderDraft = new Map<string, DeltaOperation[]>([
        ['1', [{ insert: 'Older draft', attributes: { segment: 'verse_1_1' } }]]
      ]);
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, undefined, undefined)
      ).thenReturn(of(new Map()), of(latestDraft));
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 1, timestamp, undefined)
      ).thenReturn(of(new Map()), of(olderDraft));

      // Both the latest and the timestamped draft are requested again after an empty result
      expect((await service.getBookDraft(textDocId, {})).size).toBe(0);
      expect((await service.getBookDraft(textDocId, { timestamp })).size).toBe(0);
      expect(await service.getBookDraft(textDocId, {})).toBe(latestDraft);
      expect(await service.getBookDraft(textDocId, { timestamp })).toBe(olderDraft);
    });
  });

  describe('canApplyDraft', () => {
    it('should allow applying if all criteria are met', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const draftOps: DeltaOperation[] = [
        { insert: 'In the beginning', attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(true);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(false);

      expect(service.canApplyDraft(projectProfile, book, chapter, draftOps)).toBe(true);
    });

    it('should not allow applying if lacking chapter edit permission', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const draftOps: DeltaOperation[] = [
        { insert: 'In the beginning', attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(false);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(false);

      expect(service.canApplyDraft(projectProfile, book, chapter, draftOps)).toBe(false);
    });

    it('should not allow applying if lacking general edit permission', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const draftOps: DeltaOperation[] = [
        { insert: 'In the beginning', attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(true);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(false);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(false);

      expect(service.canApplyDraft(projectProfile, book, chapter, draftOps)).toBe(false);
    });

    it('should not allow applying if data is not in sync', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const draftOps: DeltaOperation[] = [
        { insert: 'In the beginning', attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(true);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(false);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(false);

      expect(service.canApplyDraft(projectProfile, book, chapter, draftOps)).toBe(false);
    });

    it('should not allow applying if editing is disabled', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const draftOps: DeltaOperation[] = [
        { insert: 'In the beginning', attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(true);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(true);

      expect(service.canApplyDraft(projectProfile, book, chapter, draftOps)).toBe(false);
    });

    it('should not allow applying if draft is corrupted', async () => {
      const projectProfile = instance(mock<SFProjectProfile>());
      const book = 1;
      const chapter = 1;
      const badOps: DeltaOperation[] = [
        { attributes: { segment: 'verse_1_1', draft: true } },
        { insert: 'God created the heavens and the earth', attributes: { segment: 'verse_1_2', draft: true } }
      ];

      when(mockedTextDocService.hasChapterEditPermission(projectProfile, book, chapter)).thenReturn(true);
      when(mockedTextDocService.userHasGeneralEditRight(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isDataInSync(projectProfile)).thenReturn(true);
      when(mockedTextDocService.isEditingDisabled(projectProfile)).thenReturn(false);

      expect(service.canApplyDraft(projectProfile, book, chapter, badOps)).toBe(false);
    });
  });

  describe('getFirstDraftedChapter', () => {
    it('should find the first chapter with verse text in a whole-book draft', async () => {
      // The source only had text in chapter 3, but the whole book was drafted, so chapters 1 and 2 have only the book
      // heading and the AI-generated remark, with blank verses. Map order is not chapter order.
      const timestamp = new Date('2026-10-14T06:37:16.000Z');
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 61, timestamp, undefined)
      ).thenReturn(
        of(
          new Map<string, DeltaOperation[]>([
            ['4', chapterOps(4, 'Know this first of all')],
            ['3', chapterOps(3, 'This is now the second letter')],
            ['2', chapterOps(2, '')],
            ['1', [...bookHeadingOps, ...chapterOps(1, '')]]
          ])
        )
      );

      expect(await service.getFirstDraftedChapter('project01', 61, timestamp)).toBe(3);
    });

    it('should return undefined when no chapter has verse text', async () => {
      when(
        mockedDraftGenerationService.getGeneratedDraftBookDeltaOperations('project01', 61, undefined, undefined)
      ).thenReturn(of(new Map<string, DeltaOperation[]>([['1', [...bookHeadingOps, ...chapterOps(1, '')]]])));

      expect(await service.getFirstDraftedChapter('project01', 61)).toBeUndefined();
    });
  });

  describe('opsHaveVerseText', () => {
    it('should return true if a verse segment has text', () => {
      expect(service.opsHaveVerseText(chapterOps(1, 'In the beginning'))).toBeTrue();
    });

    it('should not count the book heading or the AI-generated remark', () => {
      const ops: DeltaOperation[] = [...bookHeadingOps, ...chapterOps(1, '')];
      expect(service.opsHaveVerseText(ops)).toBeFalse();
      // The editor's rule counts this chapter as having a draft
      expect(service.opsHaveContent(ops)).toBeTrue();
    });

    it('should not count a verse segment with only whitespace', () => {
      expect(service.opsHaveVerseText(chapterOps(1, ' '))).toBeFalse();
    });
  });

  describe('opsHaveContent', () => {
    it('should return false if all ops are blank', () => {
      const ops: DeltaOperation[] = [{ insert: {} }, { insert: {} }];
      expect(service.opsHaveContent(ops)).toBeFalse();
    });

    it('should return true if any op has content', () => {
      const ops: DeltaOperation[] = [{ insert: 'content' }];
      expect(service.opsHaveContent(ops)).toBeTrue();
    });

    it('should return false if the only op with content is a trailing newline', () => {
      const newLineNotFinalOp: DeltaOperation[] = [{ insert: '\n' }, { insert: {} }];
      expect(service.opsHaveContent(newLineNotFinalOp)).toBeTrue();

      const newLineFinalOp: DeltaOperation[] = [{ insert: {} }, { insert: '\n' }];
      expect(service.opsHaveContent(newLineFinalOp)).toBeFalse();
    });
  });
});

/** The ops before the first chapter marker, which are in the draft of chapter 1. */
const bookHeadingOps: DeltaOperation[] = [
  { insert: '- Source Project', attributes: { segment: 'id_1' } },
  { insert: '\n', attributes: { book: { code: '2PE', style: 'id' } } }
];

/** The draft of a chapter with two verses, each with the given text, or blank if the text is empty. */
function chapterOps(chapter: number, verseText: string): DeltaOperation[] {
  const verseOps = (verse: number): DeltaOperation[] => [
    { insert: { verse: { number: `${verse}`, style: 'v' } } },
    { insert: verseText === '' ? { blank: true } : verseText, attributes: { segment: `verse_${chapter}_${verse}` } }
  ];
  return [
    { insert: { chapter: { number: `${chapter}`, style: 'c' } } },
    { insert: `This draft of 2PE ${chapter} was generated by AI.`, attributes: { segment: 'rem_1' } },
    { insert: '\n', attributes: { para: { style: 'rem' } } },
    { insert: { blank: true }, attributes: { segment: 'p_1' } },
    ...verseOps(1),
    ...verseOps(2),
    { insert: '\n', attributes: { para: { style: 'p' } } }
  ];
}
