import { z } from "zod";
import { apiRequest, type Todo } from "../lib/api";
import { defineTool, type ToolDef } from "./define";

const AUTH_NOTE =
  "Requires sign-in: the user is identified by the session token in the request's Authorization header, so never ask for or pass a token. Todos are private, so there is no lookup by email.";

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

export function todoTools(): ToolDef[] {
  return [getTodos, addTodo, completeTodo] as ToolDef[];
}
