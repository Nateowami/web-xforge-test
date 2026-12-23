import { AfterViewInit, Component, DestroyRef, Input, OnChanges, SimpleChanges, ViewChild } from '@angular/core';
import { VerseRef } from '@sillsdev/scripture';
import { combineLatest, EMPTY, startWith, Subject, switchMap } from 'rxjs';
import { FontService } from 'xforge-common/font.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { TextComponent } from '../../../shared/text/text.component';
import { formatFontSizeToRems } from '../../../shared/utils';
import { getVerseRefFromSegmentRef } from '../../../shared/verse-utils';
import { CopyrightBannerComponent } from '../../../shared/copyright-banner/copyright-banner.component';
import { TextDocIdPipe } from '../../../shared/text/text-doc-id.pipe';
@Component({
  selector: 'app-editor-resource',
  templateUrl: './editor-resource.component.html',
  styleUrl: '../editor.component.scss',
  imports: [CopyrightBannerComponent, TextComponent, TextDocIdPipe]
})
export class EditorResourceComponent implements AfterViewInit, OnChanges {
  @Input() projectId?: string;
  @Input() bookNum?: number;
  @Input() chapter?: number;
  /** The segment selected in the target text. */
  @Input() segmentRef?: string;
  /** Whether the target text is focused, so its verse is highlighted. */
  @Input() highlightSegment?: boolean;

  @ViewChild(TextComponent) resourceText!: TextComponent;

  isRightToLeft = false;
  fontSize?: string;
  font?: string;
  hasCopyrightBanner: boolean = false;
  copyrightBanner?: string;
  copyrightNotice?: string;

  inputChanged$ = new Subject<void>();

  constructor(
    private readonly destroyRef: DestroyRef,
    private readonly projectService: SFProjectService,
    private readonly fontService: FontService
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.segmentRef != null || changes.highlightSegment != null) {
      this.highlightTargetVerse();
    }
    this.inputChanged$.next();
  }

  ngAfterViewInit(): void {
    this.initProjectDetails();
  }

  /**
   * Highlights the verse that is selected in the target text, or clears the highlight if the target is not focused or no
   * segment is selected. The segments are given to the text explicitly, rather than by setting its current segment,
   * because clicking in the resource changes the text's current segment.
   */
  protected highlightTargetVerse(): void {
    // The text is not in the template until there is a project, and its loaded event calls this again
    if (this.resourceText == null) {
      return;
    }
    if (this.highlightSegment !== true) {
      this.resourceText.clearHighlight();
      return;
    }
    let segmentRefs: string[] = [];
    if (this.segmentRef != null && this.bookNum != null) {
      const verseRef: VerseRef | undefined = getVerseRefFromSegmentRef(this.bookNum, this.segmentRef);
      // A segment outside of any verse, such as a heading, is matched by its own ref
      segmentRefs = verseRef == null ? [this.segmentRef] : this.resourceText.getVerseSegments(verseRef);
    }
    this.resourceText.highlight(segmentRefs);
  }

  private initProjectDetails(): void {
    combineLatest([this.resourceText.editorCreated, this.inputChanged$.pipe(startWith(undefined))])
      .pipe(
        quietTakeUntilDestroyed(this.destroyRef),
        switchMap(() => {
          if (this.projectId == null || this.bookNum == null || this.chapter == null) {
            return EMPTY;
          }

          return this.projectService.getProfile(this.projectId);
        })
      )
      .subscribe((projectDoc: SFProjectProfileDoc) => {
        this.hasCopyrightBanner = projectDoc.data?.copyrightBanner != null;
        this.copyrightBanner = projectDoc.data?.copyrightBanner ?? '';
        this.copyrightNotice = projectDoc.data?.copyrightNotice;
        this.isRightToLeft = projectDoc.data?.isRightToLeft ?? false;
        this.fontSize = formatFontSizeToRems(projectDoc.data?.defaultFontSize);
        this.font = this.fontService.getFontFamilyFromProject(projectDoc);
      });
  }
}
