"use client";

import { type DragEvent, type FormEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { type Category, errorMessage } from "@/lib/api";
import { hasSameCategoryOrder } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice, Modal } from "./ui";

type DropTarget = { id: string; edge: "before" | "after" };
const SCROLL_EDGE = 44;
const MAX_SCROLL_SPEED = 12;

function useDragScrolling(list: RefObject<HTMLOListElement | null>) {
  const speed = useRef(0);
  const frame = useRef<number>(0);

  function scroll() {
    frame.current = 0;
    if (!list.current || !speed.current) return;
    list.current.scrollTop += speed.current;
    frame.current = requestAnimationFrame(scroll);
  }

  function update(pointerY: number) {
    if (!list.current) return;
    const { top, bottom } = list.current.getBoundingClientRect();
    const distance = Math.max(0, SCROLL_EDGE - (pointerY - top)) * -1
      + Math.max(0, SCROLL_EDGE - (bottom - pointerY));
    speed.current = Math.round(Math.max(-1, Math.min(1, distance / SCROLL_EDGE)) * MAX_SCROLL_SPEED);
    if (speed.current && !frame.current) frame.current = requestAnimationFrame(scroll);
  }

  function stop() {
    speed.current = 0;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return { update, stop };
}

function PositionField({ name, position, total, onMove }: {
  name: string; position: number; total: number; onMove: (index: number, field: HTMLInputElement | null) => void;
}) {
  const { t } = useLanguage();
  const [input, setInput] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const destination = Number(input);
    if (!Number.isInteger(destination) || destination < 1 || destination > total) return;
    setInput(null);
    if (destination !== position) onMove(destination - 1, field.current);
  }

  return (
    <form className="category-position-form" onSubmit={submit}>
      <input ref={field} className="field" type="number" min={1} max={total} required
        aria-label={t("{0} 的目标位置", name)}
        value={input ?? position}
        onChange={(event) => setInput(event.target.value)}
      />
      <button type="submit" className="button button-small" disabled={input === null || Number(input) === position}>
        {t("移至")}
      </button>
    </form>
  );
}

export function CategoryOrderEditor({ categories, onClose, onSave }: {
  categories: Category[]; onClose: () => void; onSave: (categories: Category[]) => Promise<void>;
}) {
  const { t, categoryLabel } = useLanguage();
  const [draft, setDraft] = useState(categories);
  const [draggedId, setDraggedId] = useState<string>();
  const [dropTarget, setDropTarget] = useState<DropTarget>();
  const [announcement, setAnnouncement] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const movedField = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const dragScroll = useDragScrolling(listRef);
  const hasChanges = !hasSameCategoryOrder(draft, categories);

  useLayoutEffect(() => {
    const field = movedField.current;
    movedField.current = null;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "nearest" });
  }, [draft]);

  function move(category: Category, destination: number) {
    const from = draft.indexOf(category);
    if (from === -1 || from === destination) return;
    const next = draft.filter((item) => item.id !== category.id);
    next.splice(destination, 0, category);
    setDraft(next);
    setAnnouncement(t("已将“{0}”移到第 {1} 位。", categoryLabel(category), destination + 1));
  }

  function beginDrag(event: DragEvent, id: string) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
    setDraggedId(id);
  }

  function endDrag() {
    dragScroll.stop();
    setDraggedId(undefined);
    setDropTarget(undefined);
  }

  function getDropEdge(event: DragEvent<HTMLLIElement>) {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    return event.clientY < top + height / 2 ? "before" : "after";
  }

  function showDropTarget(event: DragEvent<HTMLLIElement>, id: string) {
    if (!draggedId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const edge = getDropEdge(event);
    setDropTarget((previous) => previous?.id === id && previous.edge === edge ? previous : { id, edge });
  }

  function drop(event: DragEvent<HTMLLIElement>, targetIndex: number) {
    event.preventDefault();
    const from = draft.findIndex(({ id }) => id === draggedId);
    const insertionIndex = getDropEdge(event) === "after" ? targetIndex + 1 : targetIndex;
    endDrag();
    if (from !== -1) move(draft[from], insertionIndex > from ? insertionIndex - 1 : insertionIndex);
  }

  async function save() {
    setIsSaving(true);
    setError("");
    try {
      await onSave(draft);
      onClose();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal title={t("调整分类顺序")} onClose={onClose} isBusy={isSaving} wide>
      <p className="muted category-order-help">{t("拖动手柄排序，或输入目标位置后点「移至」。保存后，题库和分类选择框会使用这个顺序。")}</p>
      <fieldset disabled={isSaving}>
        <ol className="category-reorder-list" ref={listRef}
          onDragOver={(event) => { if (draggedId) dragScroll.update(event.clientY); }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) dragScroll.stop();
          }}
        >
          {draft.map((category, index) => {
            const name = categoryLabel(category);
            const edge = dropTarget?.id === category.id && draggedId !== category.id ? dropTarget.edge : undefined;
            return (
              <li className="category-reorder-row" key={category.id} data-drop={edge} data-dragging={draggedId === category.id || undefined}
                onDragOver={(event) => showDropTarget(event, category.id)}
                onDrop={(event) => drop(event, index)}
              >
                <span className="category-drag-handle" draggable={!isSaving} onDragStart={(event) => beginDrag(event, category.id)} onDragEnd={endDrag} aria-hidden="true">
                  <GripVertical size={19} />
                </span>
                <span className="category-reorder-number">{index + 1}</span>
                <span className="category-reorder-name">{name}</span>
                <PositionField name={name} position={index + 1} total={draft.length} onMove={(destination, field) => {
                  movedField.current = field;
                  move(category, destination);
                }} />
              </li>
            );
          })}
        </ol>
      </fieldset>
      <span className="visually-hidden" role="status">{announcement}</span>
      <ErrorNotice message={error} />
      <div className="modal-actions">
        <button type="button" className="button" disabled={isSaving} onClick={onClose}>{t("取消")}</button>
        <button type="button" className="button button-primary" disabled={isSaving || !hasChanges || !!draggedId} onClick={() => void save()}>
          {t(isSaving ? "保存中…" : "保存顺序")}
        </button>
      </div>
    </Modal>
  );
}
