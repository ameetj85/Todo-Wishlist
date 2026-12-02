import express from 'express';
import type { Prisma, Todo } from '@prisma/client';
import { prisma } from '../db/prisma';
import { requireUserAuth } from '../middleware/auth';
import { toSqliteDateOnly } from '../utils/dates';

const router = express.Router();

router.use(requireUserAuth);

function toTodoResponse(row: Todo) {
  return {
    todo_id: row.todoId,
    user_id: row.userId,
    name: row.name,
    description: row.description,
    due_date: row.dueDate,
    remind_me: !!row.remindMe,
    reminder_date: row.reminderDate,
    reminder_sent: !!row.reminderSent,
    created_date: row.createdDate,
    category: row.category,
    completed: !!row.completed,
  };
}

function parseTodoId(value: unknown): number | null {
  // parseInt coerces non-strings the same way the JS version did.
  const todoId = Number.parseInt(value as string, 10);
  return Number.isInteger(todoId) && todoId > 0 ? todoId : null;
}

function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidDateTime(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const MAX_IMPORT_RECORDS = 5000;
const IMPORT_MODES = ['append', 'replace'];

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean';
}

type ParsedImport =
  | { error: string; data?: undefined }
  | { error?: undefined; data: Prisma.TodoCreateManyInput };

// Validates one exported todo and maps it to Prisma data (ids are ignored).
function parseImportedTodo(raw: unknown, userId: string): ParsedImport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'must be an object' };
  }

  const {
    name,
    description,
    category,
    due_date,
    completed,
    remind_me,
    reminder_date,
    reminder_sent,
    created_date,
  } = raw as Record<string, unknown>;

  if (!isNonEmptyString(name)) return { error: 'name is required' };
  if (!isNonEmptyString(description)) return { error: 'description is required' };
  if (!isNonEmptyString(category)) return { error: 'category is required' };
  if (
    due_date !== undefined &&
    due_date !== null &&
    (typeof due_date !== 'string' || !isValidDate(due_date))
  ) {
    return { error: 'due_date must be null or YYYY-MM-DD format' };
  }
  if (!isOptionalBoolean(completed)) return { error: 'completed must be a boolean' };
  if (!isOptionalBoolean(remind_me)) return { error: 'remind_me must be a boolean' };
  if (
    reminder_date !== undefined &&
    reminder_date !== null &&
    (typeof reminder_date !== 'string' || !isValidDateTime(reminder_date))
  ) {
    return { error: 'reminder_date must be null or a valid datetime' };
  }
  if (!isOptionalBoolean(reminder_sent)) {
    return { error: 'reminder_sent must be a boolean' };
  }
  if (reminder_sent === true && (reminder_date ?? null) === null) {
    return { error: 'reminder_date is required when reminder_sent is true' };
  }

  return {
    data: {
      userId,
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      dueDate: (due_date as string | null | undefined) ?? null,
      completed: !!completed,
      remindMe: !!remind_me,
      reminderDate: (reminder_date as string | null | undefined) ?? null,
      reminderSent: !!reminder_sent,
      createdDate:
        typeof created_date === 'string' && isValidDate(created_date)
          ? created_date
          : toSqliteDateOnly(Date.now()),
    },
  };
}

router.post('/import', async (req, res) => {
  const { mode = 'append', todos } = req.body ?? {};

  if (!IMPORT_MODES.includes(mode)) {
    return res.status(400).json({ error: 'mode must be "append" or "replace"' });
  }
  if (!Array.isArray(todos)) {
    return res.status(400).json({ error: 'todos must be an array' });
  }
  if (todos.length > MAX_IMPORT_RECORDS) {
    return res
      .status(400)
      .json({ error: `Cannot import more than ${MAX_IMPORT_RECORDS} todos at once` });
  }

  const rows: Prisma.TodoCreateManyInput[] = [];
  for (const [index, raw] of todos.entries()) {
    const parsed = parseImportedTodo(raw, req.user.id);
    if (parsed.error !== undefined) {
      return res.status(400).json({ error: `todos[${index}]: ${parsed.error}` });
    }
    rows.push(parsed.data);
  }

  const result = await prisma.$transaction(async (transaction) => {
    const removed =
      mode === 'replace'
        ? (await transaction.todo.deleteMany({ where: { userId: req.user.id } })).count
        : 0;
    const created = await transaction.todo.createMany({ data: rows });
    return { imported: created.count, removed };
  });

  return res.json(result);
});

router.post('/', async (req, res) => {
  const {
    name,
    description,
    due_date,
    category,
    completed,
    remind_me,
    reminder_date,
    reminder_sent,
  } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  if (!description || typeof description !== 'string' || !description.trim()) {
    return res.status(400).json({ error: 'description is required' });
  }
  if (!category || typeof category !== 'string' || !category.trim()) {
    return res.status(400).json({ error: 'category is required' });
  }
  if (
    due_date !== undefined &&
    due_date !== null &&
    (typeof due_date !== 'string' || !isValidDate(due_date))
  ) {
    return res
      .status(400)
      .json({ error: 'due_date must be in YYYY-MM-DD format' });
  }
  if (completed !== undefined && typeof completed !== 'boolean') {
    return res.status(400).json({ error: 'completed must be a boolean' });
  }
  if (remind_me !== undefined && typeof remind_me !== 'boolean') {
    return res.status(400).json({ error: 'remind_me must be a boolean' });
  }
  if (
    reminder_date !== undefined &&
    reminder_date !== null &&
    (typeof reminder_date !== 'string' || !isValidDateTime(reminder_date))
  ) {
    return res
      .status(400)
      .json({ error: 'reminder_date must be null or a valid datetime' });
  }
  if (reminder_sent !== undefined && typeof reminder_sent !== 'boolean') {
    return res.status(400).json({ error: 'reminder_sent must be a boolean' });
  }
  if (reminder_sent === true && (reminder_date ?? null) === null) {
    return res.status(400).json({
      error: 'reminder_date is required when reminder_sent is true',
    });
  }

  const todo = await prisma.todo.create({
    data: {
      userId: req.user.id,
      name: name.trim(),
      description: description.trim(),
      dueDate: due_date ?? null,
      category: category.trim(),
      completed: !!completed,
      remindMe: remind_me ?? false,
      reminderDate: reminder_date ?? null,
      reminderSent: reminder_sent ?? false,
      createdDate: toSqliteDateOnly(Date.now()),
    },
  });

  return res.status(201).json({ todo: toTodoResponse(todo) });
});

router.get('/', async (req, res) => {
  const dueTodayOrOverdueOpenOnly =
    req.query.due_today_open === '1' || req.query.due_today_open === 'true';

  const where: Prisma.TodoWhereInput = { userId: req.user.id };

  if (dueTodayOrOverdueOpenOnly) {
    where.dueDate = {
      not: null,
      lte: toSqliteDateOnly(Date.now()),
    };
    where.completed = false;
  }

  const todos = await prisma.todo.findMany({
    where,
    orderBy: [{ createdDate: 'desc' }, { todoId: 'desc' }],
  });

  return res.json({ todos: todos.map(toTodoResponse) });
});

router.get('/:todoId', async (req, res) => {
  const todoId = parseTodoId(req.params.todoId);
  if (!todoId) return res.status(400).json({ error: 'Invalid todo_id' });

  const todo = await prisma.todo.findFirst({
    where: { todoId, userId: req.user.id },
  });

  if (!todo) return res.status(404).json({ error: 'Todo not found' });
  return res.json({ todo: toTodoResponse(todo) });
});

router.put('/', async (req, res) => {
  const todoId = parseTodoId(req.body.todo_id);
  if (!todoId) return res.status(400).json({ error: 'Invalid todo_id' });

  const {
    name,
    description,
    due_date,
    category,
    completed,
    remind_me,
    reminder_date,
    reminder_sent,
  } = req.body;
  const data: Prisma.TodoUpdateManyMutationInput = {};

  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim())
      return res.status(400).json({ error: 'name must be a non-empty string' });
    data.name = name.trim();
  }
  if (description !== undefined) {
    if (typeof description !== 'string' || !description.trim())
      return res
        .status(400)
        .json({ error: 'description must be a non-empty string' });
    data.description = description.trim();
  }
  if (category !== undefined) {
    if (typeof category !== 'string' || !category.trim())
      return res
        .status(400)
        .json({ error: 'category must be a non-empty string' });
    data.category = category.trim();
  }
  if (due_date !== undefined) {
    if (
      due_date !== null &&
      (typeof due_date !== 'string' || !isValidDate(due_date))
    ) {
      return res
        .status(400)
        .json({ error: 'due_date must be null or YYYY-MM-DD format' });
    }
    data.dueDate = due_date;
  }
  if (completed !== undefined) {
    if (typeof completed !== 'boolean')
      return res.status(400).json({ error: 'completed must be a boolean' });
    data.completed = completed;
  }
  if (remind_me !== undefined) {
    if (typeof remind_me !== 'boolean')
      return res.status(400).json({ error: 'remind_me must be a boolean' });
    data.remindMe = remind_me;
  }
  if (reminder_date !== undefined) {
    if (
      reminder_date !== null &&
      (typeof reminder_date !== 'string' || !isValidDateTime(reminder_date))
    ) {
      return res
        .status(400)
        .json({ error: 'reminder_date must be null or a valid datetime' });
    }
    data.reminderDate = reminder_date;
  }
  if (reminder_sent !== undefined) {
    if (typeof reminder_sent !== 'boolean')
      return res
        .status(400)
        .json({ error: 'reminder_sent must be a boolean' });
    data.reminderSent = reminder_sent;
  }

  const touchesReminderState =
    reminder_sent !== undefined || reminder_date !== undefined;

  if (touchesReminderState) {
    const existingTodo = await prisma.todo.findFirst({
      where: { todoId, userId: req.user.id },
      select: { reminderDate: true, reminderSent: true },
    });

    if (!existingTodo) {
      return res.status(404).json({ error: 'Todo not found' });
    }

    const nextReminderSent =
      reminder_sent !== undefined ? reminder_sent : !!existingTodo.reminderSent;
    const nextReminderDate =
      reminder_date !== undefined ? reminder_date : existingTodo.reminderDate;

    if (nextReminderSent === true && nextReminderDate === null) {
      return res.status(400).json({
        error: 'reminder_date is required when reminder_sent is true',
      });
    }
  }

  if (Object.keys(data).length === 0) {
    return res
      .status(400)
      .json({ error: 'At least one updatable field is required' });
  }

  const result = await prisma.todo.updateMany({
    where: { todoId, userId: req.user.id },
    data,
  });

  if (result.count === 0)
    return res.status(404).json({ error: 'Todo not found' });

  const todo = await prisma.todo.findFirst({
    where: { todoId, userId: req.user.id },
  });

  // The row was just updated under the same filter, so it exists.
  return res.json({ todo: toTodoResponse(todo!) });
});

router.delete('/:todoId', async (req, res) => {
  const todoId = parseTodoId(req.params.todoId);
  if (!todoId) return res.status(400).json({ error: 'Invalid todo_id' });

  const result = await prisma.todo.deleteMany({
    where: { todoId, userId: req.user.id },
  });

  if (result.count === 0)
    return res.status(404).json({ error: 'Todo not found' });
  return res.json({ message: 'Todo deleted successfully' });
});

export default router;
