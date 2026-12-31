# @dnd-kit - Drag and Drop Toolkit

## Overview

**Package**: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`
**Version**: @dnd-kit/core ^6.3.1, @dnd-kit/sortable ^10.0.0, @dnd-kit/utilities ^3.2.2
**Purpose**: Modern, lightweight, performant drag and drop toolkit for React with accessibility-first design
**Full Reference**: https://docs.dndkit.com/

## Why @dnd-kit for Sovrium

- **Headless Architecture**: Full control over markup and styling (matches TanStack Table philosophy)
- **Accessibility-First**: Built-in ARIA attributes, keyboard navigation, and screen reader announcements
- **React 19 Compatible**: Hooks-based API designed for modern React
- **TypeScript Native**: Complete type definitions with excellent inference
- **Performant**: Uses CSS transforms (not layout shifts) for smooth 60fps animations
- **Modular**: Install only what you need (@dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities)
- **Extensible**: Custom sensors, collision detection algorithms, and modifiers
- **Tailwind-Friendly**: No imposed styles, compose with utility classes

## Installation

Already installed in Sovrium:

```json
{
  "dependencies": {
    "@dnd-kit/core": "^6.3.1",
    "@dnd-kit/sortable": "^10.0.0",
    "@dnd-kit/utilities": "^3.2.2"
  }
}
```

## Package Structure

| Package              | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `@dnd-kit/core`      | Core drag and drop primitives (DndContext, sensors, collision detection) |
| `@dnd-kit/sortable`  | Sortable list preset (SortableContext, useSortable, sorting strategies)  |
| `@dnd-kit/utilities` | Helper utilities (CSS transform, scroll detection)                       |

## Core Concepts

### DndContext

The root provider that enables drag and drop within its children:

```tsx
import { DndContext, closestCenter, DragEndEvent } from '@dnd-kit/core'

function App() {
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (active.id !== over?.id) {
      // Reorder logic here
    }
  }

  return (
    <DndContext
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      {/* Draggable and droppable children */}
    </DndContext>
  )
}
```

### Sensors

Sensors detect user input to initiate drag operations:

```tsx
import { useSensor, useSensors, PointerSensor, KeyboardSensor } from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'

function App() {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8, // 8px movement required before drag starts
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  return <DndContext sensors={sensors}>{/* ... */}</DndContext>
}
```

### Collision Detection

Algorithms that determine which droppable a draggable is over:

| Algorithm          | Use Case                        |
| ------------------ | ------------------------------- |
| `closestCenter`    | Sortable lists (most common)    |
| `closestCorners`   | Grid layouts                    |
| `rectIntersection` | Free-form drag areas            |
| `pointerWithin`    | Precise pointer-based detection |

## Sortable Lists

The most common pattern in Sovrium (Kanban cards, field reordering, navigation items):

```tsx
import { useState } from 'react'
import { DndContext, closestCenter, DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

interface Item {
  id: string
  label: string
}

function SortableItem({ id, label }: Item) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 rounded border bg-white p-3 shadow-sm"
      {...attributes}
      {...listeners}
    >
      <span className="cursor-grab text-gray-400">&#x2630;</span>
      <span>{label}</span>
    </div>
  )
}

function SortableList() {
  const [items, setItems] = useState<Item[]>([
    { id: '1', label: 'First item' },
    { id: '2', label: 'Second item' },
    { id: '3', label: 'Third item' },
  ])

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      setItems((prev) => {
        const oldIndex = prev.findIndex((item) => item.id === active.id)
        const newIndex = prev.findIndex((item) => item.id === over.id)
        return arrayMove(prev, oldIndex, newIndex)
      })
    }
  }

  return (
    <DndContext
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={items.map((i) => i.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="flex flex-col gap-2">
          {items.map((item) => (
            <SortableItem
              key={item.id}
              {...item}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}
```

### Sorting Strategies

| Strategy                        | Use Case                     |
| ------------------------------- | ---------------------------- |
| `verticalListSortingStrategy`   | Vertical lists (most common) |
| `horizontalListSortingStrategy` | Horizontal lists, tabs       |
| `rectSortingStrategy`           | Grid layouts                 |
| `rectSwappingStrategy`          | Grid with swap behavior      |

## Kanban Board Pattern

Multi-container drag and drop for Kanban views:

```tsx
import { useState } from 'react'
import {
  DndContext,
  DragOverlay,
  closestCorners,
  DragStartEvent,
  DragOverEvent,
  DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'

interface KanbanCard {
  id: string
  title: string
  columnId: string
}

interface Column {
  id: string
  title: string
}

function KanbanBoard() {
  const [columns] = useState<Column[]>([
    { id: 'todo', title: 'To Do' },
    { id: 'in-progress', title: 'In Progress' },
    { id: 'done', title: 'Done' },
  ])

  const [cards, setCards] = useState<KanbanCard[]>([
    { id: 'card-1', title: 'Design UI', columnId: 'todo' },
    { id: 'card-2', title: 'Build API', columnId: 'in-progress' },
    { id: 'card-3', title: 'Write tests', columnId: 'done' },
  ])

  const [activeId, setActiveId] = useState<string | null>(null)

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id))
  }

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    if (!over) return

    const activeCard = cards.find((c) => c.id === active.id)
    if (!activeCard) return

    // Determine target column
    const overCard = cards.find((c) => c.id === over.id)
    const targetColumnId = overCard?.columnId ?? String(over.id)

    if (activeCard.columnId !== targetColumnId) {
      setCards((prev) =>
        prev.map((card) => (card.id === active.id ? { ...card, columnId: targetColumnId } : card))
      )
    }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    setActiveId(null)

    if (!over || active.id === over.id) return

    const activeCard = cards.find((c) => c.id === active.id)
    const overCard = cards.find((c) => c.id === over.id)

    if (activeCard && overCard && activeCard.columnId === overCard.columnId) {
      setCards((prev) => {
        const columnCards = prev.filter((c) => c.columnId === activeCard.columnId)
        const oldIndex = columnCards.findIndex((c) => c.id === active.id)
        const newIndex = columnCards.findIndex((c) => c.id === over.id)
        const reordered = arrayMove(columnCards, oldIndex, newIndex)

        return prev.filter((c) => c.columnId !== activeCard.columnId).concat(reordered)
      })
    }
  }

  const activeCard = cards.find((c) => c.id === activeId)

  return (
    <DndContext
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="flex gap-4">
        {columns.map((column) => {
          const columnCards = cards.filter((c) => c.columnId === column.id)
          return (
            <div
              key={column.id}
              className="w-72 rounded-lg bg-gray-100 p-4"
            >
              <h3 className="mb-3 font-semibold">{column.title}</h3>
              <SortableContext
                items={columnCards.map((c) => c.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="flex flex-col gap-2">
                  {columnCards.map((card) => (
                    <SortableItem
                      key={card.id}
                      id={card.id}
                      label={card.title}
                    />
                  ))}
                </div>
              </SortableContext>
            </div>
          )
        })}
      </div>

      <DragOverlay>
        {activeCard ? (
          <div className="rounded border bg-white p-3 shadow-lg">{activeCard.title}</div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
```

## Integration with TanStack Query

Persist reorder changes to the server:

```tsx
import { useMutation, useQueryClient } from '@tanstack/react-query'

function SortableListWithPersistence() {
  const queryClient = useQueryClient()

  const reorderMutation = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      const response = await fetch('/api/items/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds }),
      })
      if (!response.ok) throw new Error('Failed to reorder')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['items'] })
    },
  })

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      setItems((prev) => {
        const reordered = arrayMove(
          prev,
          prev.findIndex((i) => i.id === active.id),
          prev.findIndex((i) => i.id === over.id)
        )
        // Persist new order
        reorderMutation.mutate(reordered.map((i) => i.id))
        return reordered
      })
    }
  }

  // ... rest of component
}
```

## Sovrium-Specific Patterns

### Presentation Layer Only

@dnd-kit is strictly a presentation-layer concern:

- **Drag interactions**: Handled in React components (`src/presentation/render/`)
- **Reorder logic**: Pure `arrayMove` in component state
- **Persistence**: Via TanStack Query mutations to API endpoints
- **Business rules**: Validated in Effect.ts application layer (e.g., permission checks)

### Accessibility

@dnd-kit provides accessibility out of the box:

```tsx
<DndContext
  accessibility={{
    announcements: {
      onDragStart({ active }) {
        return `Picked up item ${active.id}`
      },
      onDragOver({ active, over }) {
        return over
          ? `Item ${active.id} is over ${over.id}`
          : `Item ${active.id} is no longer over a droppable area`
      },
      onDragEnd({ active, over }) {
        return over
          ? `Item ${active.id} was dropped on ${over.id}`
          : `Item ${active.id} was dropped`
      },
    },
  }}
>
  {/* ... */}
</DndContext>
```

## Key Differences from Generic Usage

- **Presentation-only**: Drag logic stays in components; reorder persistence goes through TanStack Query mutations
- **Tailwind styling**: Use utility classes for drag states (opacity, shadow, scale)
- **No global state**: Component-local state with server sync via mutations
- **Effect.ts validation**: Permission checks for drag operations happen in the application layer

## Best Practices for Sovrium

1. **Use `activationConstraint`** on PointerSensor to prevent accidental drags (8-10px minimum)
2. **Memoize sensor config** with `useSensors` to prevent unnecessary re-renders
3. **Use DragOverlay** for a smooth drag preview (avoid layout shifts)
4. **Debounce server persistence** to avoid excessive API calls during rapid reordering
5. **Provide keyboard support** via KeyboardSensor for accessibility compliance
6. **Keep IDs as strings** for consistency with @dnd-kit's API
7. **Use `CSS.Transform.toString()`** from @dnd-kit/utilities for performant transforms

## Common Pitfalls

- Do not forget to spread `{...attributes}` and `{...listeners}` on draggable elements
- Do not use layout-based positioning (top/left) instead of CSS transforms for drag movement
- Do not mutate the items array directly; always create a new array with `arrayMove`
- Do not skip the `DragOverlay` for multi-container setups (causes visual glitches)
- Do not forget `activationConstraint` on PointerSensor (prevents click vs drag confusion)
- Do not create new sensor instances on every render (use `useSensors` hook)

## References

- Documentation: https://docs.dndkit.com/
- GitHub: https://github.com/clauderic/dnd-kit
- Sortable preset: https://docs.dndkit.com/presets/sortable
- Multi-container examples: https://docs.dndkit.com/presets/sortable/sortable#multiple-containers
- Accessibility: https://docs.dndkit.com/guides/accessibility
