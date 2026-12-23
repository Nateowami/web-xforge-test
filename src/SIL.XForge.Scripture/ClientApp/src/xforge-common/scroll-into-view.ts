import { AfterViewInit, Directive, ElementRef } from '@angular/core';

@Directive({ selector: '[appScrollIntoView]' })
export class ScrollIntoViewDirective implements AfterViewInit {
  constructor(private readonly elementRef: ElementRef<HTMLElement>) {}

  ngAfterViewInit(): void {
    setTimeout(() => this.scrollIntoViewIfNeeded(this.elementRef.nativeElement), 0);
  }

  private scrollIntoViewIfNeeded(element: HTMLElement): void {
    const scrollElement = nearestScrollingAncestor(element);
    const padding = 5;
    if (scrollElement) {
      let insufficientScroll = element.getBoundingClientRect().bottom - scrollElement.getBoundingClientRect().bottom;
      insufficientScroll += padding;
      if (insufficientScroll > 0) {
        scrollElement.scrollBy(0, insufficientScroll);
      } else {
        let excessiveScroll = scrollElement.getBoundingClientRect().top - element.getBoundingClientRect().top;
        excessiveScroll += padding;
        if (excessiveScroll > 0) {
          scrollElement.scrollBy(0, -excessiveScroll);
        }
      }
    }
  }
}

export function nearestScrollingAncestor(element: Element): HTMLElement | null {
  const parent = element.parentElement;
  if (parent == null) {
    return null;
  } else if (
    parent.scrollHeight > parent.clientHeight &&
    ['scroll', 'auto'].includes(window.getComputedStyle(parent).overflowY as string)
  ) {
    return parent;
  } else {
    return nearestScrollingAncestor(parent);
  }
}

/**
 * Scrolls a group of elements to the middle of the visible area of their nearest scrolling ancestor, unless they are
 * already fully visible. A group taller than the visible area gets its top aligned with the top of the visible area.
 * @param elements The elements, which must share the same nearest scrolling ancestor.
 * @param coveredTopHeight The height, in pixels, of anything that covers the top of the scrolling ancestor, such as a
 * sticky toolbar. An element under it is not visible.
 */
export function scrollElementsIntoView(elements: Element[], coveredTopHeight: number = 0): void {
  const scrollElement: HTMLElement | null = elements.length === 0 ? null : nearestScrollingAncestor(elements[0]);
  if (scrollElement == null) {
    return;
  }

  const elementBounds: DOMRect[] = elements.map(element => element.getBoundingClientRect());
  const top: number = Math.min(...elementBounds.map(bounds => bounds.top));
  const bottom: number = Math.max(...elementBounds.map(bounds => bounds.bottom));
  const scrollElementBounds: DOMRect = scrollElement.getBoundingClientRect();
  const visibleTop: number = scrollElementBounds.top + coveredTopHeight;
  if (top >= visibleTop && bottom <= scrollElementBounds.bottom) {
    return;
  }

  const visibleHeight: number = scrollElement.clientHeight - coveredTopHeight;
  const offset: number = Math.max(0, (visibleHeight - (bottom - top)) / 2);
  scrollElement.scrollTop += top - visibleTop - offset;
}
