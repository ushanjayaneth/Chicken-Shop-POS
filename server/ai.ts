import { z } from 'zod';

const requestSchema = z.object({
  workspace: z.enum(['coconut', 'shop']),
  message: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(4000),
      }),
    )
    .max(16)
    .default([]),
  context: z.record(z.string(), z.unknown()).default({}),
});

export interface ProposedAiAction {
  id: string;
  tool: string;
  title: string;
  summary: string;
  args: Record<string, unknown>;
}

const COCONUT_TOOLS = [
  {
    name: 'coconut_record_husking',
    description:
      'Propose a coconut husking batch for a worker. Reduces unhusked stock, increases dehusked stock, increases husk stock (costed at ratePerNut), and adds earned wages to worker.',
    parameters: {
      type: 'OBJECT',
      properties: {
        workerId: { type: 'STRING', description: 'Matching staff ID from context.staff' },
        workerName: { type: 'STRING', description: 'Worker name' },
        date: { type: 'STRING', description: 'YYYY-MM-DD work date (defaults to context.today)' },
        count: { type: 'NUMBER', description: 'Number of coconuts husked (> 0)' },
        ratePerNut: { type: 'NUMBER', description: 'Rate per coconut in Rs. (> 0)' },
        rawPid: { type: 'STRING', description: 'Optional unhusked product ID' },
        outPid: { type: 'STRING', description: 'Optional dehusked product ID' },
        huskPid: { type: 'STRING', description: 'Optional coconut husk product ID' },
      },
      required: ['workerId', 'workerName', 'count', 'ratePerNut'],
    },
  },
  {
    name: 'coconut_record_sorting',
    description:
      'Propose sorting a dehusked coconut batch into graded products (Large, Small, DC) and optional spoiled/rejected wastage.',
    parameters: {
      type: 'OBJECT',
      properties: {
        srcPid: { type: 'STRING', description: 'Source dehusked product ID' },
        date: { type: 'STRING', description: 'YYYY-MM-DD date' },
        outputs: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              pid: { type: 'STRING' },
              qty: { type: 'NUMBER' },
            },
            required: ['pid', 'qty'],
          },
        },
        wasteQty: { type: 'NUMBER', description: 'Spoiled/rejected nut count (0 if none)' },
        wasteReason: { type: 'STRING', description: 'Reason for rejects if wasteQty > 0' },
      },
      required: ['srcPid', 'outputs'],
    },
  },
  {
    name: 'coconut_add_stock',
    description: 'Propose adding/purchasing stock for an existing coconut product.',
    parameters: {
      type: 'OBJECT',
      properties: {
        pid: { type: 'STRING', description: 'Product ID from context.products' },
        qty: { type: 'NUMBER', description: 'Quantity added (> 0)' },
        unitCost: { type: 'NUMBER', description: 'Buying price per unit in Rs. (>= 0)' },
        supplierId: { type: 'STRING', description: 'Supplier ID or empty string for direct cash' },
        paid: { type: 'BOOLEAN', description: 'true if paid now, false if on supplier credit' },
      },
      required: ['pid', 'qty', 'unitCost', 'paid'],
    },
  },
  {
    name: 'coconut_pay_worker',
    description: 'Propose paying a worker an advance or wage settlement from the cash drawer.',
    parameters: {
      type: 'OBJECT',
      properties: {
        workerId: { type: 'STRING', description: 'Staff ID from context.staff' },
        workerName: { type: 'STRING', description: 'Worker name' },
        amount: { type: 'NUMBER', description: 'Amount in Rs. (> 0)' },
        kind: { type: 'STRING', enum: ['advance', 'settlement'], description: 'advance or settlement' },
      },
      required: ['workerId', 'workerName', 'amount', 'kind'],
    },
  },
  {
    name: 'coconut_record_expense',
    description: 'Propose recording an operating expense (Rent, Electricity, Transport, Labour, Other).',
    parameters: {
      type: 'OBJECT',
      properties: {
        description: { type: 'STRING' },
        category: { type: 'STRING', enum: ['Rent', 'Electricity', 'Transport', 'Labour', 'Other'] },
        amount: { type: 'NUMBER', description: 'Amount in Rs. (> 0)' },
      },
      required: ['description', 'category', 'amount'],
    },
  },
  {
    name: 'coconut_record_wastage',
    description: 'Propose recording spoiled, damaged, or lost stock.',
    parameters: {
      type: 'OBJECT',
      properties: {
        pid: { type: 'STRING', description: 'Product ID' },
        qty: { type: 'NUMBER', description: 'Wasted quantity (> 0)' },
        reason: { type: 'STRING', enum: ['Spoiled', 'Damaged', 'Lost / theft', 'Own use', 'Other'] },
      },
      required: ['pid', 'qty', 'reason'],
    },
  },
  {
    name: 'coconut_drawer_movement',
    description: 'Propose a cash drawer deposit or withdrawal.',
    parameters: {
      type: 'OBJECT',
      properties: {
        direction: { type: 'STRING', enum: ['in', 'out'] },
        amount: { type: 'NUMBER', description: 'Amount in Rs. (> 0)' },
        reason: { type: 'STRING' },
        effect: { type: 'STRING', enum: ['cash', 'profit', 'income'] },
        note: { type: 'STRING' },
      },
      required: ['direction', 'amount', 'reason', 'effect'],
    },
  },
];

const SHOP_TOOLS = [
  {
    name: 'shop_record_expense',
    description: 'Propose recording an operating expense in the Shop POS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        description: { type: 'STRING' },
        category: { type: 'STRING' },
        amount: { type: 'NUMBER', description: 'Amount in LKR (> 0)' },
        paymentMethod: { type: 'STRING', enum: ['cash', 'card', 'bank', 'qr'] },
      },
      required: ['description', 'category', 'amount', 'paymentMethod'],
    },
  },
  {
    name: 'shop_adjust_stock',
    description: 'Propose adjusting an inventory item quantity (+ add or - remove) in the Shop POS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Inventory item ID from context.inventory' },
        itemName: { type: 'STRING' },
        quantity: { type: 'NUMBER', description: 'Positive or negative non-zero adjustment' },
        reason: { type: 'STRING' },
      },
      required: ['itemId', 'quantity', 'reason'],
    },
  },
  {
    name: 'shop_record_wastage',
    description: 'Propose recording stock wastage in the Shop POS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Inventory item ID from context.inventory' },
        itemName: { type: 'STRING' },
        quantity: { type: 'NUMBER', description: 'Positive quantity wasted' },
        reason: { type: 'STRING' },
      },
      required: ['itemId', 'quantity', 'reason'],
    },
  },
  {
    name: 'shop_collect_customer_loan',
    description: 'Propose recording a customer loan repayment in the Shop POS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customerId: { type: 'STRING' },
        customerName: { type: 'STRING' },
        amount: { type: 'NUMBER', description: 'Amount in LKR (> 0)' },
        method: { type: 'STRING', enum: ['cash', 'card', 'qr'] },
        note: { type: 'STRING' },
      },
      required: ['customerId', 'amount', 'method'],
    },
  },
];

function buildSystemPrompt(workspace: 'coconut' | 'shop', context: Record<string, unknown>): string {
  return `You are the smart POS & Operations AI Assistant for "Mr. Chicken House" (${workspace === 'coconut' ? 'Coconut Retail & Processing Workspace' : 'Chicken Shop Retail POS'}).
You fluently understand Sinhala (සිංහල), Singlish (romanized Sinhala like "ada kamal pol 500k leli gahuwa, ru.200 dunna"), Tamil (தமிழ்), and English.
Always reply in the SAME language/style the user wrote in (if Singlish, reply in clear Sinhala or Singlish; if Sinhala Unicode, reply in Sinhala; if Tamil, reply in Tamil; if English, reply in English).

Rules:
1. Be concise, practical, and accurate with numbers (LKR / Rs.).
2. NEVER invent IDs, product names, worker names, or numbers. Use ONLY the exact IDs and facts in the JSON workspace context below.
3. If the user asks a question (e.g. today's profit, stock, worker balances, customer loans), answer directly from the context.
4. If the user asks to record an entry (husking, sorting, stock purchase, worker advance/wage payment, expense, wastage, drawer cash, loan collection), call the appropriate tool(s) with exact IDs from context. You may call multiple tools in one turn (for example: husking batch + worker advance payment).
5. If a required worker, product, or amount is missing or ambiguous, ask a short clarifying question instead of guessing.
6. Note that tool calls are shown to the user as Confirmation Cards — tell the user briefly to review and click Confirm to save.

Current workspace context (JSON):
${JSON.stringify(context)}`;
}

function summarizeAction(tool: string, args: Record<string, unknown>): { title: string; summary: string } {
  switch (tool) {
    case 'coconut_record_husking':
      return {
        title: 'Husking batch',
        summary: `${args.workerName || args.workerId} · ${args.count} pcs × Rs. ${args.ratePerNut} = Rs. ${Number(args.count || 0) * Number(args.ratePerNut || 0)}`,
      };
    case 'coconut_record_sorting':
      return {
        title: 'Sort dehusked batch',
        summary: `Sorted ${Array.isArray(args.outputs) ? args.outputs.length : 0} grade(s)${Number(args.wasteQty) > 0 ? ` · Rejects: ${args.wasteQty}` : ''}`,
      };
    case 'coconut_add_stock':
      return {
        title: 'Add stock',
        summary: `Qty ${args.qty} @ Rs. ${args.unitCost} (${args.paid ? 'Paid' : 'Credit'})`,
      };
    case 'coconut_pay_worker':
      return {
        title: args.kind === 'advance' ? 'Pay worker advance' : 'Pay worker wages',
        summary: `${args.workerName || args.workerId} · Rs. ${args.amount}`,
      };
    case 'coconut_record_expense':
      return {
        title: 'Record expense',
        summary: `${args.description} (${args.category}) · Rs. ${args.amount}`,
      };
    case 'coconut_record_wastage':
      return {
        title: 'Record wastage',
        summary: `Qty ${args.qty} · ${args.reason}`,
      };
    case 'coconut_drawer_movement':
      return {
        title: args.direction === 'in' ? 'Drawer deposit' : 'Drawer withdrawal',
        summary: `Rs. ${args.amount} · ${args.reason} (${args.effect})`,
      };
    case 'shop_record_expense':
      return {
        title: 'Record expense',
        summary: `${args.description} (${args.category}) · Rs. ${args.amount} via ${args.paymentMethod}`,
      };
    case 'shop_adjust_stock':
      return {
        title: 'Adjust stock',
        summary: `${args.itemName || args.itemId} · ${Number(args.quantity) > 0 ? '+' : ''}${args.quantity} (${args.reason})`,
      };
    case 'shop_record_wastage':
      return {
        title: 'Record wastage',
        summary: `${args.itemName || args.itemId} · ${args.quantity} (${args.reason})`,
      };
    case 'shop_collect_customer_loan':
      return {
        title: 'Collect customer loan',
        summary: `${args.customerName || args.customerId} · Rs. ${args.amount} (${args.method})`,
      };
    default:
      return { title: tool, summary: JSON.stringify(args) };
  }
}

async function callGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  contents: Array<{ role: string; parts: Array<{ text: string }> }>,
  tools: unknown[],
) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ functionDeclarations: tools }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
      }),
      signal: AbortSignal.timeout(25000),
    },
  );
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; status?: string };
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  };
  if (!response.ok) {
    throw Object.assign(new Error(payload.error?.message || `Gemini error (${response.status})`), {
      status: response.status,
    });
  }
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const textParts: string[] = [];
  const actions: ProposedAiAction[] = [];
  for (const part of parts) {
    if (part.text) textParts.push(part.text);
    if (part.functionCall?.name) {
      const args = part.functionCall.args ?? {};
      const { title, summary } = summarizeAction(part.functionCall.name, args);
      actions.push({
        id: `ai-${Date.now()}-${actions.length}-${Math.random().toString(36).slice(2, 7)}`,
        tool: part.functionCall.name,
        title,
        summary,
        args,
      });
    }
  }
  return {
    reply:
      textParts.join('\n').trim() ||
      (actions.length ? 'Please review and confirm the action(s) below.' : 'No response generated.'),
    actions,
    model,
  };
}

export function createAiHandler(env: NodeJS.ProcessEnv = process.env) {
  return async (request: Request): Promise<Response> => {
    const reply = (value: unknown, status = 200) =>
      Response.json(value, {
        status,
        headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' },
      });

    if (request.method !== 'POST') {
      return reply({ error: 'Method not allowed.' }, 405);
    }

    const apiKey = env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return reply(
        { error: 'AI Assistant is not configured yet. Add GEMINI_API_KEY in server environment variables.' },
        503,
      );
    }

    let parsed: z.infer<typeof requestSchema>;
    try {
      const body = await request.json();
      parsed = requestSchema.parse(body);
    } catch {
      return reply({ error: 'Invalid AI request payload.' }, 400);
    }

    const systemPrompt = buildSystemPrompt(parsed.workspace, parsed.context);
    const tools = parsed.workspace === 'coconut' ? COCONUT_TOOLS : SHOP_TOOLS;
    const contents = [
      ...parsed.history.map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text }],
      })),
      { role: 'user', parts: [{ text: parsed.message }] },
    ];

    const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest'];
    let lastError: unknown;
    for (const model of models) {
      try {
        const result = await callGemini(apiKey, model, systemPrompt, contents, tools);
        return reply(result);
      } catch (error) {
        lastError = error;
        const status = (error as { status?: number }).status;
        if (status === 429 || status === 404 || (status && status >= 500)) continue;
        break;
      }
    }
    const message = lastError instanceof Error ? lastError.message : 'AI service is temporarily unavailable.';
    return reply({ error: message }, 502);
  };
}
