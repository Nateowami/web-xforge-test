import { nearestScrollingAncestor, scrollElementsIntoView } from './scroll-into-view';

describe('scroll-into-view', () => {
  let env: TestEnvironment;

  beforeEach(() => {
    env = new TestEnvironment();
  });

  afterEach(() => {
    env.scrollElement.remove();
  });

  describe('nearestScrollingAncestor', () => {
    it('skips ancestors that do not scroll', () => {
      expect(nearestScrollingAncestor(env.rows[0])).toBe(env.scrollElement);
    });

    it('returns null when no ancestor scrolls', () => {
      expect(nearestScrollingAncestor(env.scrollElement)).toBeNull();
    });
  });

  describe('scrollElementsIntoView', () => {
    it('scrolls elements to the middle when they are below or above the visible area', () => {
      scrollElementsIntoView([env.rows[10]]);
      expect(env.topOf(env.rows[10])).toEqual(40);

      scrollElementsIntoView([env.rows[4]]);
      expect(env.topOf(env.rows[4])).toEqual(40);
    });

    it('does not scroll when all elements are fully visible', () => {
      env.scrollElement.scrollTop = 100;
      scrollElementsIntoView([env.rows[5], env.rows[9]]);
      expect(env.scrollElement.scrollTop).toEqual(100);
    });

    it('scrolls when only some of the elements are visible', () => {
      // Rows 0 to 4 are visible
      scrollElementsIntoView([env.rows[4], env.rows[5], env.rows[6]]);
      expect(env.topOf(env.rows[4])).toEqual(20);
    });

    it('scrolls elements out from under the covered area', () => {
      env.scrollElement.scrollTop = 100;
      scrollElementsIntoView([env.rows[5]], 40);
      // The middle of the 60px that are not covered
      expect(env.topOf(env.rows[5])).toEqual(60);
    });

    it('aligns the top of elements that are taller than the visible area', () => {
      scrollElementsIntoView(env.rows.slice(5, 10), 40);
      expect(env.topOf(env.rows[5])).toEqual(40);
    });

    it('does nothing when there are no elements or nothing scrolls', () => {
      scrollElementsIntoView([]);
      scrollElementsIntoView([env.scrollElement]);
      expect(env.scrollElement.scrollTop).toEqual(0);
    });
  });
});

/** A 100px high scrolling element. Its twenty 20px high rows are in a wrapper element that does not scroll. */
class TestEnvironment {
  readonly scrollElement: HTMLElement = document.createElement('div');
  readonly rows: HTMLElement[] = [];

  constructor() {
    this.scrollElement.style.height = '100px';
    this.scrollElement.style.overflowY = 'auto';
    const content: HTMLElement = document.createElement('div');
    for (let i = 0; i < 20; i++) {
      const row: HTMLElement = document.createElement('div');
      row.style.height = '20px';
      content.append(row);
      this.rows.push(row);
    }
    this.scrollElement.append(content);
    document.body.append(this.scrollElement);
  }

  /** The distance from the top of the scrolling element to the top of the given element. */
  topOf(element: HTMLElement): number {
    return element.getBoundingClientRect().top - this.scrollElement.getBoundingClientRect().top;
  }
}
