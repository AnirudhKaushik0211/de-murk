// Edit history (FR-14): undo and redo of EditStates, at least 50 steps. DOM-free so Node tests exercise it (AC-09).
// A slider drag calls preview() for every input event and commit() once when the drag ends, so one drag is one undo step.
import { statesEqual, cloneState } from '../core/schema.mjs';

export const HISTORY_LIMIT = 200;

export class History {
  constructor(initial, limit = HISTORY_LIMIT) {
    this.limit = limit;
    this.cur = cloneState(initial);
    this.undoStack = [];
    this.redoStack = [];
    this.base = null;
  }

  get state() { return this.cur; }
  get canUndo() { return this.base !== null ? !statesEqual(this.base, this.cur) || this.undoStack.length > 0 : this.undoStack.length > 0; }
  get canRedo() { return this.base === null && this.redoStack.length > 0; }

  // Live change without a history entry (slider drag in progress).
  preview(next) {
    if (this.base === null) this.base = this.cur;
    this.cur = cloneState(next);
    return this.cur;
  }

  // Ends a drag: records one undo step when the state really changed.
  commit() {
    if (this.base !== null) {
      if (!statesEqual(this.base, this.cur)) {
        this.undoStack.push(this.base);
        if (this.undoStack.length > this.limit) this.undoStack.shift();
        this.redoStack.length = 0;
      }
      this.base = null;
    }
    return this.cur;
  }

  // One complete edit (button press, Auto-correct, reset).
  set(next) {
    this.commit();
    this.preview(next);
    return this.commit();
  }

  undo() {
    this.commit();
    if (!this.undoStack.length) return null;
    this.redoStack.push(this.cur);
    this.cur = this.undoStack.pop();
    return this.cur;
  }

  redo() {
    this.commit();
    if (!this.redoStack.length) return null;
    this.undoStack.push(this.cur);
    this.cur = this.redoStack.pop();
    return this.cur;
  }
}
