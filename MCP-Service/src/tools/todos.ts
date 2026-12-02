import { z } from "zod";
import { apiRequest, type Todo } from "../lib/api";
import { defineTool, type ToolDef } from "./define";

const AUTH_NOTE =
  "Requires sign-in: the user is identified by the session or access token in the request's Authorization header, so never ask for or pass a token. Todos are private, so there is no lookup by email.";

export const getTodos = defineTool({
  name: "get-todos",
  title: "Get todos",
  description: `Retrieve the signed-in user's todos with each todo's todo_id, name, description, category, due_date (YYYY-MM-DD or null), completed flag and reminder settings. ${AUTH_NOTE}`,
  input: z.object({
    dueTodayOrOverdue: z
      .boolean()
      .optional()
      .describe("true returns only open todos due today or earlier."),
    openOnly: z.boolean().optional().describe("true leaves out completed todos."),
  }),
  kind: "read",
  auth: "user",
  async run({ dueTodayOrOverdue, openOnly }, token) {
    const query = dueTodayOrOverdue ? "?due_today_open=1" : "";
    const { todos } = await apiRequest<{ todos: Todo[] }>(token, "GET", `/api/todos${query}`);
    const result = openOnly ? todos.filter((t) => !t.completed) : todos;
    return { count: result.length, todos: result };
  },
});

export const addTodo = defineTool({
  name: "add-todo",
  title: "Add todo",
  description: `Add a todo for the signed-in user. Name, description and category are required. Categories are free text: call get-todos first and reuse an existing category when one fits. ${AUTH_NOTE}`,
  input: z.object({
    name: z.string().min(1).describe("Short title."),
    description: z.string().min(1).describe("What needs doing. Repeat the name if there is nothing more to say."),
    category: z.string().min(1),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("YYYY-MM-DD."),
  }),
  kind: "write",
  auth: "user",
  async run({ name, description, category, dueDate }, token) {
    const { todo } = await apiRequest<{ todo: Todo }>(token, "POST", "/api/todos", {
      name,
      description,
      category,
      due_date: dueDate ?? null,
    });
    return { added: todo };
  },
});

export const completeTodo = defineTool({
  name: "complete-todo",
  title: "Complete todo",
  description: `Mark one of the signed-in user's todos as done, or as not done with completed: false. ${AUTH_NOTE}`,
  input: z.object({
    todoId: z.number().int().positive().describe("The todo's todo_id, from get-todos."),
    completed: z.boolean().optional().describe("Defaults to true."),
  }),
  kind: "write",
  auth: "user",
  async run({ todoId, completed }, token) {
    const { todo } = await apiRequest<{ todo: Todo }>(token, "PUT", "/api/todos", {
      todo_id: todoId,
      completed: completed ?? true,
    });
    return { updated: todo };
  },
});

const todoId = z.number().int().positive().describe("The todo's todo_id, from get-todos.");

export const updateTodo = defineTool({
  name: "update-todo",
  title: "Update todo",
  description: `Change one of the signed-in user's todos: its name, description, category or due date. Pass only the fields that change; dueDate: null removes the due date. To mark it done, use complete-todo. ${AUTH_NOTE}`,
  input: z.object({
    todoId,
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    category: z.string().min(1).optional().describe("Reuse an existing category from get-todos when one fits."),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional()
      .describe("YYYY-MM-DD, or null to remove the due date."),
  }),
  kind: "write",
  auth: "user",
  async run({ todoId, name, description, category, dueDate }, token) {
    const changes = Object.fromEntries(
      Object.entries({ name, description, category, due_date: dueDate }).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(changes).length === 0) throw new Error("Pass at least one field to change.");
    const { todo } = await apiRequest<{ todo: Todo }>(token, "PUT", "/api/todos", { todo_id: todoId, ...changes });
    return { updated: todo };
  },
});

export const deleteTodo = defineTool({
  name: "delete-todo",
  title: "Delete todo",
  description: `Permanently delete one of the signed-in user's todos. To keep it but mark it done, use complete-todo instead. ${AUTH_NOTE}`,
  input: z.object({ todoId }),
  kind: "destructive",
  auth: "user",
  async run({ todoId }, token) {
    // Read it first so the result can say what was deleted.
    const { todo } = await apiRequest<{ todo: Todo }>(token, "GET", `/api/todos/${todoId}`);
    await apiRequest(token, "DELETE", `/api/todos/${todoId}`);
    return { deleted: { todo_id: todo.todo_id, name: todo.name } };
  },
});

export function todoTools(): ToolDef[] {
  return [getTodos, addTodo, updateTodo, completeTodo, deleteTodo] as ToolDef[];
}
