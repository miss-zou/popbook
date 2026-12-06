/**
 * V3.1 可信宿主 Bootstrap 组装器、前置语法预检（L-011）与全局异常捕获（L-012）。
 *
 * 核心不变量：
 * 1. 组装内联 `<script>` 时 100% 保留原始换行，绝不压成单行（根治 L-011 `//` 注释吞代码）。
 * 2. 组装前执行完整语句/表达式上下文感知的 ECMAScript 词法扫描（精确区分独立语句块 `{...}` 与对象字面量、
 *    区分 `/regex/flags` 与除法、递归扫描 `${...}` 模板插值）+ JavaScript 语法预检；语法错误立即返回 `SCENE_SYNTAX_ERROR`。
 * 3. `READY` 信号仅由宿主 Bootstrap 在 `mount()` 无异常完成后经一次性 Nonce 握手的专用 `MessagePort` 发出。
 * 4. 场景模块强制包裹于 `'use strict'` + `.call(__BivviaSafeGlobal__, ...)` + `WeakMap` DOM 膜代理（遮蔽 `document.defaultView`、
 *    `ownerDocument.defaultView`、`UIEvent.prototype.view`、`Function.prototype.constructor` 与 `[Unforgeable]` `window.parent`/`top`）。
 */

import { V31_PROTOCOL_VERSION, V31_SANDBOX_CSP } from '../avCompiler/bridge';
import { resolveSandboxRuntimes, type SandboxRuntimeId } from '../../sandboxRuntimes';
import type { FaultCode } from './types';

export const V31_BOOT_MESSAGE_TYPE = 'BIVVIA_V31_BOOT' as const;
export const MAX_MODULE_CODE_CHARS = 160_000;
export const MAX_STAGE_MARKUP_CHARS = 120_000;

export interface AssembleSandboxOptions {
  /** 宿主生成的单次挂载随机 Nonce（仅匹配该 Nonce 的初始握手消息可移交 MessagePort）。 */
  sessionNonce: string;
  /** 白名单离线能力包列表。 */
  requiredRuntimes: readonly string[];
  /** Tier-2 场景模块脚本（调用 `BivviaHost.registerScene(...)`）。 */
  moduleCode: string;
  /** 可选静态舞台初始标记（如安全 SVG 容器），将挂载于 `#bivvia-stage-root` 内。 */
  stageMarkup?: string;
  /** 页面标题（仅无障碍展示）。 */
  title?: string;
}

export type AssembleSandboxResult =
  | {
      ok: true;
      srcdoc: string;
      csp: string;
      resolvedRuntimes: SandboxRuntimeId[];
      scriptBlocks: string[];
    }
  | {
      ok: false;
      faultCode: FaultCode;
      violations: string[];
      message: string;
    };

/** 生成一次性高熵随机 Nonce / SessionId（兼容浏览器 WebCrypto 与无头环境）。 */
export function generateSessionNonce(prefix = 'v31'): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${prefix}_${hex}`;
}

// ============================================================================
// 语句位 + 表达式位完整感知 ECMAScript 词法脱敏扫描器
// ============================================================================

/** 后跟表达式操作数（即若后跟 `{` 则该 `{` 为对象字面量而非语句块，且后跟 `/` 为正则）的关键字。 */
const EXPR_OPERAND_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'yield',
  'await',
]);

/** 后跟语句或语句块 `{...}`（且后跟 `/` 为正则）的控制流关键字。 */
const STATEMENT_BODY_KEYWORDS = new Set(['else', 'do', 'try', 'finally']);

/** 后跟 `(...)` 条件头、且闭括号 `)` 后进入新语句位（可紧跟 `{...}` 语句块或 `/regex/`）的关键字。 */
const STATEMENT_HEADER_KEYWORDS = new Set(['if', 'while', 'for', 'with', 'catch', 'switch']);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 36 ||
    code === 95 ||
    code > 0x7f
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

/**
 * 词法级扫描并剥离 JS 注释、字符串字面量与正则表达式字面量（100% 保留原始换行与可执行代码 Token）：
 * - 显式追踪 `atStatementStart`（脚本开头、`;`、`'BLOCK'` 的 `{` 与 `}`、`if/while/for/with/catch/switch(...)` 闭括号、
 *   `else/do/try/finally`、语句标签 `ident:`、`case ...:`/`default:`）与 `nextBraceIsBlock`，确保顶层/标签后/分号后的独立语句块 `{...}`
 *   精确入栈 `'BLOCK'`，闭合 `}` 后 `canStartRegex = true`，彻底阻断 `{} /'/; ... /'/;` 类词法混淆；
 * - 使用显式 `TEMPLATE | OBJECT | BLOCK` 花括号栈递归处理 `${...}` 模板插值；
 * - 合法正则（如 `{ var a = 1; } /[(]/.test("a(b)");`）被替换为中性字面量 ` 0 `，不误伤分隔符平衡预检。
 */
export function stripJsCommentsAndStrings(code: string): string {
  let out = '';
  let i = 0;
  const len = code.length;

  let canStartRegex = true;
  let atStatementStart = true;
  let nextBraceIsBlock = true;
  let pendingDeclBody: 'BLOCK' | 'EXPR_BODY' | null = null;
  let sawStmtAsync = false;
  let afterJumpStmt = false;
  let lastWasDot = false;
  let prevTokenWasStmtIdent = false;
  let prevTokenWasCaseOrDefault = false;
  let inCaseExpression = false;
  let ternaryDepth = 0;

  const parenStack: Array<{ isHeader: boolean; savedDeclBody: 'BLOCK' | 'EXPR_BODY' | null }> = [];
  const braceStack: Array<'TEMPLATE' | 'OBJECT' | 'EXPR_BODY' | 'BLOCK'> = [];
  let expectHeaderParen = false;

  function consumeTemplateContinuation(): void {
    while (i < len) {
      const ch = code[i];
      if (ch === '\\') {
        if (i + 1 < len && code[i + 1] === '\n') out += '\n';
        i += 2;
        continue;
      }
      if (ch === '`') {
        out += '""';
        i += 1;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
        lastWasDot = false;
        return;
      }
      if (ch === '$' && i + 1 < len && code[i + 1] === '{') {
        out += ' + (';
        i += 2;
        braceStack.push('TEMPLATE');
        canStartRegex = true;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
        lastWasDot = false;
        return;
      }
      if (ch === '\n') out += '\n';
      i += 1;
    }
  }

  while (i < len) {
    const ch = code[i];
    const next = i + 1 < len ? code[i + 1] : '';

    // 1. 空白与换行（完整保留换行符，处理 break/continue 行尾 ASI 换行进入新语句位）
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      if (ch === '\n') {
        out += '\n';
        if (afterJumpStmt) {
          afterJumpStmt = false;
          canStartRegex = true;
          atStatementStart = true;
          nextBraceIsBlock = true;
        }
      } else if (ch === ' ' || ch === '\t') {
        out += ch;
      }
      i += 1;
      continue;
    }

    // 2. 单行注释 `// ...`
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && code[i] !== '\n' && code[i] !== '\r') i += 1;
      continue;
    }

    // 3. 块注释 `/* ... */`
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i += 1;
      }
      i = Math.min(len, i + 2);
      continue;
    }

    // 4. 单引号 / 双引号字符串字面量
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += '""';
      i += 1;
      while (i < len && code[i] !== quote) {
        if (code[i] === '\\') {
          if (i + 1 < len && code[i + 1] === '\n') out += '\n';
          i += 2;
          continue;
        }
        if (code[i] === '\n') {
          out += '\n';
          break;
        }
        i += 1;
      }
      if (i < len && code[i] === quote) i += 1;
      canStartRegex = false;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    // 5. 模板字符串字面量 `` ` ``
    if (ch === '`') {
      out += '""';
      i += 1;
      consumeTemplateContinuation();
      continue;
    }

    // 6. 正则表达式字面量 `/pattern/flags` vs 除法 `/`、`/=`
    if (ch === '/') {
      if (canStartRegex) {
        i += 1;
        let inCharClass = false;
        while (i < len) {
          const rc = code[i];
          if (rc === '\n' || rc === '\r') break;
          if (rc === '\\') {
            i += 2;
            continue;
          }
          if (rc === '[') {
            inCharClass = true;
            i += 1;
            continue;
          }
          if (rc === ']' && inCharClass) {
            inCharClass = false;
            i += 1;
            continue;
          }
          if (rc === '/' && !inCharClass) {
            i += 1;
            while (i < len && isIdentPart(code[i])) i += 1;
            break;
          }
          i += 1;
        }
        out += ' 0 ';
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = false;
        expectHeaderParen = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
        lastWasDot = false;
        continue;
      }

      if (next === '=') {
        out += '/=';
        i += 2;
      } else {
        out += '/';
        i += 1;
      }
      canStartRegex = true;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    // 7. 标识符与关键字
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(code[i])) i += 1;
      const word = code.slice(start, i);
      out += word;

      const wasStmtStart = atStatementStart;
      const wasAfterJump = afterJumpStmt;
      afterJumpStmt = false;

      if (!lastWasDot && word === 'async') {
        sawStmtAsync = wasStmtStart;
        expectHeaderParen = false;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && (word === 'function' || word === 'class')) {
        const isDecl = wasStmtStart || sawStmtAsync;
        sawStmtAsync = false;
        pendingDeclBody = isDecl ? 'BLOCK' : 'EXPR_BODY';
        expectHeaderParen = false;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && word === 'debugger') {
        sawStmtAsync = false;
        expectHeaderParen = false;
        canStartRegex = true;
        atStatementStart = true;
        nextBraceIsBlock = true;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && (word === 'break' || word === 'continue')) {
        sawStmtAsync = false;
        afterJumpStmt = true;
        expectHeaderParen = false;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && STATEMENT_HEADER_KEYWORDS.has(word)) {
        sawStmtAsync = false;
        expectHeaderParen = true;
        canStartRegex = true;
        atStatementStart = false;
        nextBraceIsBlock = true; // 如 ES2019 无参 `catch { ... }`
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && STATEMENT_BODY_KEYWORDS.has(word)) {
        sawStmtAsync = false;
        expectHeaderParen = false;
        canStartRegex = true;
        atStatementStart = true;
        nextBraceIsBlock = true;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else if (!lastWasDot && word === 'default') {
        sawStmtAsync = false;
        expectHeaderParen = false;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = true;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = true;
      } else if (!lastWasDot && EXPR_OPERAND_KEYWORDS.has(word)) {
        sawStmtAsync = false;
        if (word === 'case' && wasStmtStart) {
          inCaseExpression = true;
        }
        expectHeaderParen = false;
        canStartRegex = true;
        atStatementStart = false;
        nextBraceIsBlock = false;
        prevTokenWasStmtIdent = false;
        prevTokenWasCaseOrDefault = false;
      } else {
        sawStmtAsync = false;
        if (wasAfterJump) {
          // `break label` 或 `continue label`：遇到换行时同样触发 ASI 进入新语句位
          afterJumpStmt = true;
        }
        expectHeaderParen = false;
        canStartRegex = false;
        atStatementStart = false;
        nextBraceIsBlock = pendingDeclBody !== null;
        prevTokenWasStmtIdent = wasStmtStart && !lastWasDot;
        prevTokenWasCaseOrDefault = false;
      }
      lastWasDot = false;
      continue;
    }

    // 8. 数值字面量
    if (isDigit(ch) || (ch === '.' && isDigit(next))) {
      const start = i;
      i += 1;
      while (i < len && (isIdentPart(code[i]) || code[i] === '.')) i += 1;
      out += code.slice(start, i);
      canStartRegex = false;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    // 9. 圆括号、花括号与方括号栈维护
    if (ch === '(') {
      parenStack.push({ isHeader: expectHeaderParen, savedDeclBody: pendingDeclBody });
      pendingDeclBody = null;
      sawStmtAsync = false;
      afterJumpStmt = false;
      expectHeaderParen = false;
      out += '(';
      i += 1;
      canStartRegex = true;
      atStatementStart = false;
      nextBraceIsBlock = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === ')') {
      const frame = parenStack.length > 0 ? parenStack.pop()! : { isHeader: false, savedDeclBody: null };
      pendingDeclBody = frame.savedDeclBody;
      afterJumpStmt = false;
      out += ')';
      i += 1;
      canStartRegex = frame.isHeader;
      atStatementStart = frame.isHeader;
      nextBraceIsBlock = frame.isHeader || pendingDeclBody === 'BLOCK';
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '{') {
      let kind: 'OBJECT' | 'EXPR_BODY' | 'BLOCK';
      if (pendingDeclBody !== null) {
        kind = pendingDeclBody;
        pendingDeclBody = null;
      } else if (atStatementStart || nextBraceIsBlock) {
        kind = 'BLOCK';
      } else {
        kind = 'OBJECT';
      }
      braceStack.push(kind);
      sawStmtAsync = false;
      afterJumpStmt = false;
      out += '{';
      i += 1;
      canStartRegex = true;
      atStatementStart = kind !== 'OBJECT';
      nextBraceIsBlock = kind !== 'OBJECT';
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '}') {
      const popped = braceStack.length > 0 ? braceStack.pop()! : 'BLOCK';
      afterJumpStmt = false;
      if (popped === 'TEMPLATE') {
        out += ') + ""';
        i += 1;
        consumeTemplateContinuation();
        continue;
      }
      out += '}';
      i += 1;
      const isBlockClose = popped === 'BLOCK';
      canStartRegex = isBlockClose;
      atStatementStart = isBlockClose;
      nextBraceIsBlock = isBlockClose;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '[') {
      out += '[';
      i += 1;
      canStartRegex = true;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === ']') {
      out += ']';
      i += 1;
      canStartRegex = false;
      atStatementStart = false;
      nextBraceIsBlock = true; // 计算属性方法 `[sym]() {` 或数组下标
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    // 10. 分号、冒号、问号、箭头 `=>`、自增自减与点号
    if (ch === ';') {
      out += ';';
      i += 1;
      canStartRegex = true;
      atStatementStart = true;
      nextBraceIsBlock = true;
      inCaseExpression = false;
      ternaryDepth = 0;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '?') {
      if (next === '.' || next === '?') {
        out += ch + next;
        i += 2;
      } else {
        out += '?';
        i += 1;
        ternaryDepth += 1;
      }
      canStartRegex = true;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === ':') {
      out += ':';
      i += 1;
      if (ternaryDepth > 0) {
        ternaryDepth -= 1;
        canStartRegex = true;
        atStatementStart = false;
        nextBraceIsBlock = false;
      } else if (prevTokenWasStmtIdent || prevTokenWasCaseOrDefault || inCaseExpression) {
        // 语句标签 `blk:`、`default:` 或 `case expr:` 结束 -> 进入新语句起始位！
        inCaseExpression = false;
        canStartRegex = true;
        atStatementStart = true;
        nextBraceIsBlock = true;
      } else {
        // 对象字面量属性 `key: value`
        canStartRegex = true;
        atStatementStart = false;
        nextBraceIsBlock = false;
      }
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '=' && next === '>') {
      out += '=>';
      i += 2;
      pendingDeclBody = 'BLOCK';
      afterJumpStmt = false;
      canStartRegex = true;
      atStatementStart = false;
      nextBraceIsBlock = true; // 箭头函数体 `() => { ... }`
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      out += ch + next;
      i += 2;
      canStartRegex = false;
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      lastWasDot = false;
      continue;
    }

    if (ch === '.') {
      if (next === '.' && code[i + 2] === '.') {
        out += '...';
        i += 3;
        canStartRegex = true;
        lastWasDot = false;
      } else {
        out += '.';
        i += 1;
        canStartRegex = false;
        lastWasDot = true;
      }
      atStatementStart = false;
      nextBraceIsBlock = false;
      expectHeaderParen = false;
      prevTokenWasStmtIdent = false;
      prevTokenWasCaseOrDefault = false;
      continue;
    }

    // 其余运算符与逗号：位于表达式操作数前位（后跟 `/` 为正则，后跟 `{` 为对象字面量）
    out += ch;
    i += 1;
    canStartRegex = true;
    atStatementStart = false;
    nextBraceIsBlock = false;
    expectHeaderParen = false;
    prevTokenWasStmtIdent = false;
    prevTokenWasCaseOrDefault = false;
    lastWasDot = false;
  }

  return out;
}

/** 静态扫描 Tier-2 场景模块代码：拦截外联、eval、父窗口/defaultView 访问、自建定时器与伪造握手。 */
export function auditSceneModuleScript(moduleCode: string): string[] {
  const violations: string[] = [];
  if (typeof moduleCode !== 'string' || moduleCode.trim().length === 0) {
    return ['empty_module_code'];
  }
  if (moduleCode.length > MAX_MODULE_CODE_CHARS) {
    violations.push(`module_code_too_large:${moduleCode.length}`);
  }
  if (/<\/?script\b/i.test(moduleCode)) {
    violations.push('raw_script_tag_forbidden');
  }

  const stripped = stripJsCommentsAndStrings(moduleCode);
  const rules: ReadonlyArray<readonly [RegExp, string]> = [
    [/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(/, 'dynamic_eval_forbidden'],
    [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bnavigator\s*\.\s*sendBeacon\b/, 'network_egress_forbidden'],
    [/\bimport\s*\(/, 'dynamic_import_forbidden'],
    [/\b(?:window\s*\.\s*)?(?:parent|top)\b|\bframes\b|\bopener\b|\bdefaultView\b/, 'parent_window_access_forbidden'],
    [/\bpostMessage\s*\(/, 'direct_postMessage_forbidden'],
    [/\bdocument\s*\.\s*cookie\b|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, 'storage_access_forbidden'],
    [/\bsetInterval\s*\(|\bsetTimeout\s*\(|\brequestAnimationFrame\s*\(/, 'independent_timer_forbidden'],
  ];

  for (const [re, code] of rules) {
    if (re.test(stripped)) {
      violations.push(code);
    }
  }
  return violations;
}

/** 校验静态舞台标记（仅允许无事件属性、无外联、无脚本的安全 SVG/HTML 容器）。 */
export function auditStageMarkup(stageMarkup: string): string[] {
  if (!stageMarkup) return [];
  const violations: string[] = [];
  if (stageMarkup.length > MAX_STAGE_MARKUP_CHARS) {
    violations.push(`stage_markup_too_large:${stageMarkup.length}`);
  }
  if (/<\s*\/?\s*(?:script|iframe|frame|object|embed|applet|link|meta|base|form)\b/i.test(stageMarkup)) {
    violations.push('forbidden_html_element_in_markup');
  }
  if (/\bon[a-z]+\s*=/i.test(stageMarkup)) {
    violations.push('inline_event_handler_forbidden');
  }
  if (/(?:href|src|xlink:href|action)\s*=\s*['"]?\s*(?:https?:|\/\/|javascript:|data:text\/html)/i.test(stageMarkup)) {
    violations.push('external_or_executable_uri_forbidden');
  }
  return violations;
}

/**
 * 前置 JavaScript 语法预检（根治 L-011）：
 * 仅做编译期语法解析，绝不调用生成的函数；任何 `SyntaxError`（包括单行 `//` 吞掉闭合括号）立即拦截。
 */
export function checkJavaScriptSyntax(source: string): { ok: true } | { ok: false; message: string } {
  try {
    // eslint-disable-next-line no-new-func
    new Function(source);
    return { ok: true };
  } catch (err) {
    if (err instanceof SyntaxError) {
      return { ok: false, message: err.message };
    }
    return fallbackSyntaxBalanceCheck(source);
  }
}

export function fallbackSyntaxBalanceCheck(source: string): { ok: true } | { ok: false; message: string } {
  const stripped = stripJsCommentsAndStrings(source);
  const stack: string[] = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closing = new Set([')', ']', '}']);
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      const expected = stack.pop();
      if (expected !== ch) {
        return { ok: false, message: `Unmatched token "${ch}" at offset ${i}` };
      }
    }
  }
  if (stack.length > 0) {
    return {
      ok: false,
      message: `Unclosed delimiter(s) remaining (likely truncated by // line comment): expected ${stack.reverse().join(' ')}`,
    };
  }
  return { ok: true };
}

/**
 * 将 Tier-2 场景模块脚本包裹在严格模式（`'use strict'`）与受控代理作用域内：
 * - 首行强制 `'use strict';`，彻底封死内部 `(function(){ return this; })()` 回退获取真实 `Window`；
 * - 通过 `.call(globalThis.__BivviaSafeGlobal__, ...)` 绑定顶层 `this` 为安全代理；
 * - 同时遮蔽 `document` 为安全 DOM 膜代理 `__BivviaSafeDocument__`，阻断 `document.defaultView` 与 `cookie` 穿透。
 */
export function wrapSceneModuleInSafeScope(moduleCode: string): string {
  return [
    '(function (window, self, globalThis, document, parent, top, frames, opener, postMessage, localStorage, sessionStorage, indexedDB) {',
    "  'use strict';",
    moduleCode,
    '',
    '}).call(',
    '  globalThis.__BivviaSafeGlobal__,',
    '  globalThis.__BivviaSafeGlobal__,',
    '  globalThis.__BivviaSafeGlobal__,',
    '  globalThis.__BivviaSafeGlobal__,',
    '  globalThis.__BivviaSafeDocument__,',
    '  globalThis.__BivviaBlockedWindow__,',
    '  globalThis.__BivviaBlockedWindow__,',
    '  globalThis.__BivviaBlockedWindow__,',
    '  globalThis.__BivviaBlockedWindow__,',
    '  globalThis.__BivviaBlockedPostMessage__,',
    '  globalThis.__BivviaBlockedStorage__,',
    '  globalThis.__BivviaBlockedStorage__,',
    '  globalThis.__BivviaBlockedStorage__',
    ');',
  ].join('\n');
}

/**
 * 生成可信宿主 Bootstrap 内联脚本（严格保留多行格式）。
 */
export function buildBootstrapSource(sessionNonce: string): string {
  const safeNonceJson = JSON.stringify(sessionNonce);
  return `(function (g) {
  'use strict';
  var EXPECTED_NONCE = ${safeNonceJson};
  var BOOT_TYPE = '${V31_BOOT_MESSAGE_TYPE}';
  var PROTOCOL_VERSION = ${V31_PROTOCOL_VERSION};

  // 预先捕获原生内建函数，防御场景脚本原型链污染
  var freeze = Object.freeze;
  var defineProp = Object.defineProperty;
  var hasOwn = Object.prototype.hasOwnProperty;
  var jsonStringify = JSON.stringify;
  var imul = Math.imul;
  var mathMax = Math.max;
  var mathMin = Math.min;
  var mathCeil = Math.ceil;
  var isFiniteNum = Number.isFinite;
  var ProxyCtor = typeof Proxy === 'function' ? Proxy : null;
  var WeakMapCtor = typeof WeakMap === 'function' ? WeakMap : null;

  var registeredFactory = null;
  var registrationFault = null;
  var pendingBootFault = null;
  var pendingHeightPx = null;
  var readySent = false;
  var bootConsumed = false;
  var disposed = false;
  var faulted = false;
  var port = null;
  var sessionId = '';
  var outSeq = 0;
  var expectedHostSeq = 1;
  var sceneInstance = null;
  var viewport = { width: 390, height: 480, dpr: 1 };
  var baseSeed = 1;

  function hashKey(str) {
    var h = 2166136261;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function makeRng(seedNum) {
    var a = seedNum >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = imul(t ^ (t >>> 15), t | 1);
      t ^= t + imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sendEnvelope(type, payload) {
    if (!port || disposed) return;
    outSeq += 1;
    try {
      port.postMessage({
        protocolVersion: PROTOCOL_VERSION,
        sessionId: sessionId,
        seq: outSeq,
        type: type,
        payload: payload || {}
      });
    } catch (_err) {}
  }

  function formatError(reason) {
    if (!reason) return 'Unknown sandbox runtime error';
    if (typeof reason === 'string') return reason;
    if (reason.name && reason.message) return String(reason.name) + ': ' + String(reason.message);
    if (reason.message) return String(reason.message);
    try { return jsonStringify(reason); } catch (_e) { return String(reason); }
  }

  function triggerFault(code, reason) {
    if (faulted || disposed) return;
    var msg = formatError(reason);
    if (!port) {
      if (!pendingBootFault) {
        pendingBootFault = { code: code, message: msg };
      }
      return;
    }
    faulted = true;
    if (sceneInstance && typeof sceneInstance.dispose === 'function') {
      try { sceneInstance.dispose(); } catch (_e) {}
    }
    sceneInstance = null;
    sendEnvelope('FAULT', { code: code, message: msg });
  }

  function reportViolation(detail) {
    if (disposed) return;
    if (port && !faulted) {
      faulted = true;
      sendEnvelope('VIOLATION', { code: 'SANDBOX_VIOLATION', detail: String(detail) });
    } else if (!pendingBootFault) {
      pendingBootFault = { code: 'SANDBOX_VIOLATION', message: String(detail) };
    }
  }

  function denyAccess(label) {
    reportViolation(label + '_blocked_at_runtime');
    throw new Error('SecurityError: ' + label + ' is forbidden inside Bivvia sandbox');
  }

  // 全局异常与未处理 Promise 拒绝捕获（根治 L-012）
  if (typeof g.addEventListener === 'function') {
    g.addEventListener('error', function (ev) {
      var errObj = (ev && ev.error) ? ev.error : (ev && ev.message ? ev.message : 'Uncaught window error');
      triggerFault('SCENE_RUNTIME_ERROR', errObj);
    });
    g.addEventListener('unhandledrejection', function (ev) {
      var reason = ev && 'reason' in ev ? ev.reason : 'Unhandled promise rejection';
      triggerFault('SCENE_UNHANDLED_REJECTION', reason);
    });
  }

  // 运行时越权 API 与原型链逃逸封堵
  function trapGlobal(name, label) {
    try {
      defineProp(g, name, {
        value: function () {
          denyAccess(label);
        },
        writable: false,
        configurable: false
      });
    } catch (_e) {}
  }

  function trapWindowAccessor(obj, name, label) {
    if (!obj) return;
    try {
      defineProp(obj, name, {
        get: function () {
          return denyAccess(label);
        },
        set: function () {
          return denyAccess(label);
        },
        configurable: false
      });
    } catch (_e) {}
  }

  trapGlobal('eval', 'eval');
  trapGlobal('Function', 'Function');
  trapGlobal('fetch', 'fetch');
  trapGlobal('XMLHttpRequest', 'XMLHttpRequest');
  trapGlobal('WebSocket', 'WebSocket');
  trapGlobal('EventSource', 'EventSource');
  trapGlobal('open', 'window_open');
  trapGlobal('postMessage', 'postMessage');
  trapGlobal('setTimeout', 'setTimeout');
  trapGlobal('setInterval', 'setInterval');
  trapGlobal('requestAnimationFrame', 'requestAnimationFrame');

  trapWindowAccessor(g, 'parent', 'parent_window');
  trapWindowAccessor(g, 'top', 'top_window');
  trapWindowAccessor(g, 'frames', 'frames_window');
  trapWindowAccessor(g, 'opener', 'opener_window');
  trapWindowAccessor(g, 'localStorage', 'localStorage');
  trapWindowAccessor(g, 'sessionStorage', 'sessionStorage');
  trapWindowAccessor(g, 'indexedDB', 'indexedDB');

  // 封堵 Function / AsyncFunction / GeneratorFunction / AsyncGeneratorFunction 动态构造器逃逸
  trapWindowAccessor(Function.prototype, 'constructor', 'Function_constructor');
  try {
    var asyncFnProto = Object.getPrototypeOf(async function () {});
    if (asyncFnProto) trapWindowAccessor(asyncFnProto, 'constructor', 'AsyncFunction_constructor');
  } catch (_e) {}
  try {
    var genFnProto = Object.getPrototypeOf(function* () {});
    if (genFnProto) trapWindowAccessor(genFnProto, 'constructor', 'GeneratorFunction_constructor');
  } catch (_e) {}
  try {
    var asyncGenFnProto = Object.getPrototypeOf(async function* () {});
    if (asyncGenFnProto) trapWindowAccessor(asyncGenFnProto, 'constructor', 'AsyncGeneratorFunction_constructor');
  } catch (_e) {}

  // 封堵 Document.prototype.defaultView / document.defaultView 与 UIEvent.prototype.view 反向获取 Window
  if (g.Document && g.Document.prototype) {
    trapWindowAccessor(g.Document.prototype, 'defaultView', 'document_defaultView');
    trapWindowAccessor(g.Document.prototype, 'cookie', 'document_cookie');
  }
  if (g.document && typeof g.document === 'object') {
    trapWindowAccessor(g.document, 'defaultView', 'document_defaultView');
    trapWindowAccessor(g.document, 'cookie', 'document_cookie');
  }
  if (g.UIEvent && g.UIEvent.prototype) {
    trapWindowAccessor(g.UIEvent.prototype, 'view', 'event_view');
  }
  if (g.MessageEvent && g.MessageEvent.prototype) {
    trapWindowAccessor(g.MessageEvent.prototype, 'source', 'event_source');
  }

  if (g.navigator && typeof g.navigator === 'object') {
    try {
      defineProp(g.navigator, 'sendBeacon', {
        value: function () {
          reportViolation('sendBeacon_blocked_at_runtime');
          return false;
        },
        writable: false,
        configurable: false
      });
    } catch (_e) {}
  }

  // WeakMap 双向 DOM 安全膜（拦截任何节点 / ownerDocument 上的 defaultView、cookie、view、source）
  var rawToProxy = WeakMapCtor ? new WeakMapCtor() : null;
  var proxyToRaw = WeakMapCtor ? new WeakMapCtor() : null;

  var BLOCKED_DOM_PROPS = {
    defaultView: 'document_defaultView',
    parentWindow: 'document_parentWindow',
    cookie: 'document_cookie',
    domain: 'document_domain',
    write: 'document_write',
    writeln: 'document_writeln',
    open: 'document_open',
    view: 'event_view',
    source: 'event_source'
  };

  function unwrapDomArg(val) {
    if (proxyToRaw && val && (typeof val === 'object' || typeof val === 'function')) {
      var raw = proxyToRaw.get(val);
      if (raw) return raw;
    }
    return val;
  }

  var getOwnPropDesc = Object.getOwnPropertyDescriptor;

  function wrapDomValue(val) {
    if (!ProxyCtor || !val || typeof val !== 'object') return val;
    if (proxyToRaw && proxyToRaw.has(val)) return val;
    if (rawToProxy && rawToProxy.has(val)) return rawToProxy.get(val);

    var p = new ProxyCtor(val, {
      get: function (target, prop) {
        if (typeof prop === 'string' && hasOwn.call(BLOCKED_DOM_PROPS, prop)) {
          return denyAccess(BLOCKED_DOM_PROPS[prop]);
        }
        var out = target[prop];
        if (typeof out === 'function') {
          return function () {
            var unwrappedArgs = [];
            for (var k = 0; k < arguments.length; k++) {
              var arg = arguments[k];
              if (prop === 'addEventListener' && k === 1 && typeof arg === 'function') {
                var origFn = arg;
                unwrappedArgs.push(function (ev) {
                  return origFn(wrapDomValue(ev));
                });
              } else {
                unwrappedArgs.push(unwrapDomArg(arg));
              }
            }
            return wrapDomValue(out.apply(target, unwrappedArgs));
          };
        }
        return wrapDomValue(out);
      },
      set: function (target, prop, newVal) {
        if (typeof prop === 'string' && hasOwn.call(BLOCKED_DOM_PROPS, prop)) {
          return denyAccess(BLOCKED_DOM_PROPS[prop]);
        }
        if (typeof prop === 'string' && prop.toLowerCase().indexOf('on') === 0) {
          return denyAccess('inline_dom_event_property');
        }
        target[prop] = unwrapDomArg(newVal);
        return true;
      },
      getOwnPropertyDescriptor: function (target, prop) {
        if (typeof prop === 'string' && hasOwn.call(BLOCKED_DOM_PROPS, prop)) {
          return denyAccess(BLOCKED_DOM_PROPS[prop]);
        }
        return getOwnPropDesc(target, prop);
      }
    });

    if (rawToProxy) rawToProxy.set(val, p);
    if (proxyToRaw) proxyToRaw.set(p, val);
    return p;
  }

  var safeDocumentProxy = g.document ? wrapDomValue(g.document) : null;

  var BLOCKED_GLOBAL_KEYS = {
    parent: 'parent_window',
    top: 'top_window',
    frames: 'frames_window',
    opener: 'opener_window',
    postMessage: 'postMessage',
    eval: 'eval',
    Function: 'Function',
    fetch: 'fetch',
    XMLHttpRequest: 'XMLHttpRequest',
    WebSocket: 'WebSocket',
    EventSource: 'EventSource',
    open: 'window_open',
    setTimeout: 'setTimeout',
    setInterval: 'setInterval',
    requestAnimationFrame: 'requestAnimationFrame',
    localStorage: 'localStorage',
    sessionStorage: 'sessionStorage',
    indexedDB: 'indexedDB'
  };

  var blockedWindowTrap = ProxyCtor
    ? new ProxyCtor(freeze({}), {
        get: function (_t, prop) {
          return denyAccess('cross_window_' + String(prop));
        },
        set: function (_t, prop) {
          return denyAccess('cross_window_set_' + String(prop));
        }
      })
    : freeze({
        postMessage: function () { denyAccess('cross_window_postMessage'); }
      });

  var blockedStorageTrap = ProxyCtor
    ? new ProxyCtor(freeze({}), {
        get: function (_t, prop) {
          return denyAccess('storage_' + String(prop));
        },
        set: function (_t, prop) {
          return denyAccess('storage_set_' + String(prop));
        }
      })
    : freeze({});

  var safeGlobalProxy = ProxyCtor
    ? new ProxyCtor(g, {
        get: function (target, prop) {
          if (prop === 'window' || prop === 'self' || prop === 'globalThis') {
            return safeGlobalProxy;
          }
          if (prop === 'document') {
            return safeDocumentProxy;
          }
          if (typeof prop === 'string' && hasOwn.call(BLOCKED_GLOBAL_KEYS, prop)) {
            return denyAccess(BLOCKED_GLOBAL_KEYS[prop]);
          }
          var val = target[prop];
          return typeof val === 'function' ? val.bind(target) : val;
        },
        set: function (target, prop, value) {
          if (prop === 'document' || (typeof prop === 'string' && hasOwn.call(BLOCKED_GLOBAL_KEYS, prop))) {
            return denyAccess(String(prop));
          }
          target[prop] = value;
          return true;
        },
        getOwnPropertyDescriptor: function (target, prop) {
          if (prop === 'document' || (typeof prop === 'string' && hasOwn.call(BLOCKED_GLOBAL_KEYS, prop))) {
            return denyAccess(String(prop));
          }
          return getOwnPropDesc(target, prop);
        }
      })
    : g;

  defineProp(g, '__BivviaSafeGlobal__', {
    value: safeGlobalProxy,
    writable: false,
    configurable: false,
    enumerable: false
  });
  defineProp(g, '__BivviaSafeDocument__', {
    value: safeDocumentProxy,
    writable: false,
    configurable: false,
    enumerable: false
  });
  defineProp(g, '__BivviaBlockedWindow__', {
    value: blockedWindowTrap,
    writable: false,
    configurable: false,
    enumerable: false
  });
  defineProp(g, '__BivviaBlockedPostMessage__', {
    value: function () { denyAccess('postMessage'); },
    writable: false,
    configurable: false,
    enumerable: false
  });
  defineProp(g, '__BivviaBlockedStorage__', {
    value: blockedStorageTrap,
    writable: false,
    configurable: false,
    enumerable: false
  });

  // 暴露给场景模块的唯一注册入口（只读冻结，禁止二次覆盖）
  defineProp(g, 'BivviaHost', {
    value: freeze({
      registerScene: function (modOrFactory) {
        if (registeredFactory !== null) {
          registrationFault = 'Duplicate BivviaHost.registerScene() call';
          return;
        }
        if (!modOrFactory || (typeof modOrFactory !== 'object' && typeof modOrFactory !== 'function')) {
          registrationFault = 'Scene registration must be an object or factory function';
          return;
        }
        registeredFactory = modOrFactory;
      }
    }),
    writable: false,
    configurable: false,
    enumerable: false
  });

  function createHostContext() {
    return freeze({
      get viewport() {
        return freeze({ width: viewport.width, height: viewport.height, dpr: viewport.dpr });
      },
      get seed() {
        return baseSeed;
      },
      random: function (key) {
        var combined = (baseSeed ^ hashKey(key)) >>> 0;
        return makeRng(combined);
      },
      emitGate: function (gateId) {
        if (faulted || disposed || typeof gateId !== 'string' || !gateId) return;
        sendEnvelope('GATE_INTENT', { gateId: gateId });
      },
      emitUserInteract: function () {
        if (faulted || disposed) return;
        sendEnvelope('USER_INTERACT', {});
      },
      reportHeight: function (heightPx) {
        if (faulted || disposed || typeof heightPx !== 'number' || !isFiniteNum(heightPx)) return;
        var clamped = mathMax(240, mathMin(760, mathCeil(heightPx)));
        if (!readySent) {
          pendingHeightPx = clamped;
          return;
        }
        sendEnvelope('HEIGHT', { heightPx: clamped });
      }
    });
  }

  function handlePortMessage(ev) {
    if (disposed || faulted) return;
    var env = ev && ev.data;
    if (!env || typeof env !== 'object') return;
    if (env.protocolVersion !== PROTOCOL_VERSION || env.sessionId !== sessionId) return;
    if (env.seq !== expectedHostSeq) return;
    expectedHostSeq += 1;

    var type = env.type;
    var payload = env.payload || {};

    if (type === 'RENDER_AT') {
      if (!sceneInstance) return;
      try {
        sceneInstance.renderAt(payload.timeMs, payload.frameState);
        if (!faulted && !disposed) {
          sendEnvelope('FRAME_DONE', {
            frameReqId: payload.frameReqId,
            timeMs: payload.timeMs
          });
        }
      } catch (err) {
        triggerFault('SCENE_RUNTIME_ERROR', err);
      }
      return;
    }

    if (type === 'INSPECT') {
      try {
        var snap = (sceneInstance && typeof sceneInstance.inspectSceneGraph === 'function')
          ? sceneInstance.inspectSceneGraph(payload.timeMs)
          : {
              timeMs: payload.timeMs,
              canvas: { width: viewport.width, height: viewport.height },
              elements: [],
              boundRefs: []
            };
        if (!faulted && !disposed) {
          sendEnvelope('INSPECT_RESULT', {
            inspectReqId: payload.inspectReqId,
            snapshot: snap
          });
        }
      } catch (err) {
        triggerFault('SCENE_RUNTIME_ERROR', err);
      }
      return;
    }

    if (type === 'DISPOSE') {
      disposed = true;
      if (sceneInstance && typeof sceneInstance.dispose === 'function') {
        try { sceneInstance.dispose(); } catch (_e) {}
      }
      sceneInstance = null;
      if (port) {
        try {
          outSeq += 1;
          port.postMessage({
            protocolVersion: PROTOCOL_VERSION,
            sessionId: sessionId,
            seq: outSeq,
            type: 'DISPOSED',
            payload: {}
          });
          if (typeof port.close === 'function') port.close();
        } catch (_e) {}
      }
      port = null;
    }
  }

  // 一次性 Nonce 启动握手监听
  function onBootMessage(ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object' || d.type !== BOOT_TYPE) return;
    if (bootConsumed) {
      if (port && !faulted && !disposed) {
        reportViolation('duplicate_boot_handshake');
      }
      return;
    }
    if (d.protocolVersion !== PROTOCOL_VERSION || d.sessionNonce !== EXPECTED_NONCE) {
      return;
    }
    var transferred = ev.ports && ev.ports[0];
    if (!transferred) return;

    bootConsumed = true;
    if (typeof g.removeEventListener === 'function') {
      g.removeEventListener('message', onBootMessage);
    }

    port = transferred;
    sessionId = String(d.sessionId || '');
    if (d.viewport && typeof d.viewport === 'object') {
      viewport = {
        width: Number(d.viewport.width) || 390,
        height: Number(d.viewport.height) || 480,
        dpr: Number(d.viewport.dpr) || 1
      };
    }
    if (typeof d.seed === 'number' && isFiniteNum(d.seed)) {
      baseSeed = d.seed >>> 0;
    }

    port.onmessage = handlePortMessage;
    if (typeof port.start === 'function') {
      port.start();
    }

    if (pendingBootFault) {
      faulted = true;
      sendEnvelope('FAULT', pendingBootFault);
      return;
    }
    if (registrationFault) {
      faulted = true;
      sendEnvelope('FAULT', { code: 'SCENE_INVALID_MODULE', message: registrationFault });
      return;
    }
    if (!registeredFactory) {
      faulted = true;
      sendEnvelope('FAULT', { code: 'SCENE_NOT_REGISTERED', message: 'Scene did not call BivviaHost.registerScene()' });
      return;
    }

    try {
      var ctx = createHostContext();
      var mod = typeof registeredFactory === 'function' ? registeredFactory(ctx) : registeredFactory;
      if (
        !mod ||
        typeof mod !== 'object' ||
        (typeof mod.mount !== 'function' && typeof mod.init !== 'function') ||
        typeof mod.renderAt !== 'function' ||
        typeof mod.dispose !== 'function'
      ) {
        faulted = true;
        sendEnvelope('FAULT', {
          code: 'SCENE_INVALID_MODULE',
          message: 'SceneModule must implement mount(container, ctx), renderAt(timeMs, state), and dispose()'
        });
        return;
      }

      var rawContainer = (g.document && g.document.getElementById)
        ? g.document.getElementById('bivvia-stage-root')
        : null;
      var safeContainer = rawContainer ? wrapDomValue(rawContainer) : null;

      sceneInstance = mod;
      if (typeof mod.mount === 'function') {
        mod.mount(safeContainer, ctx);
      } else {
        mod.init(ctx);
      }

      if (!faulted && !disposed) {
        readySent = true;
        sendEnvelope('READY', {
          viewport: viewport
        });
        if (pendingHeightPx !== null) {
          var initH = pendingHeightPx;
          pendingHeightPx = null;
          sendEnvelope('HEIGHT', { heightPx: initH });
        }
      }
    } catch (err) {
      triggerFault('SCENE_RUNTIME_ERROR', err);
    }
  }

  if (typeof g.addEventListener === 'function') {
    g.addEventListener('message', onBootMessage);
  }
})(globalThis);
`;
}

/** 安全转义内联脚本中可能闭合 `<script>` 标签的序列，同时 100% 保留所有换行符。 */
function escapeClosingScriptTagPreserveNewlines(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

/**
 * 组装完整受控沙箱 `srcdoc` HTML 文档。
 */
export function assembleSandboxDocument(options: AssembleSandboxOptions): AssembleSandboxResult {
  if (!options.sessionNonce || typeof options.sessionNonce !== 'string') {
    return {
      ok: false,
      faultCode: 'ASSEMBLY_REJECTED',
      violations: ['missing_session_nonce'],
      message: 'sessionNonce is required for sandbox assembly',
    };
  }

  let runtimes;
  try {
    runtimes = resolveSandboxRuntimes(options.requiredRuntimes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      faultCode: 'SANDBOX_VIOLATION',
      violations: ['unauthorized_runtime'],
      message: msg,
    };
  }

  const markupViolations = auditStageMarkup(options.stageMarkup ?? '');
  if (markupViolations.length > 0) {
    return {
      ok: false,
      faultCode: 'SANDBOX_VIOLATION',
      violations: markupViolations,
      message: `Stage markup rejected: ${markupViolations.join(', ')}`,
    };
  }

  if (typeof options.moduleCode !== 'string' || options.moduleCode.trim().length === 0) {
    return {
      ok: false,
      faultCode: 'ASSEMBLY_REJECTED',
      violations: ['empty_module_code'],
      message: 'Scene moduleCode is empty',
    };
  }

  const syntaxCheck = checkJavaScriptSyntax(options.moduleCode);
  if (!syntaxCheck.ok) {
    return {
      ok: false,
      faultCode: 'SCENE_SYNTAX_ERROR',
      violations: ['javascript_syntax_error'],
      message: `Scene script syntax preflight failed: ${syntaxCheck.message}`,
    };
  }

  const scriptViolations = auditSceneModuleScript(options.moduleCode);
  if (scriptViolations.length > 0) {
    return {
      ok: false,
      faultCode: 'SANDBOX_VIOLATION',
      violations: scriptViolations,
      message: `Scene script security preflight failed: ${scriptViolations.join(', ')}`,
    };
  }

  const wrappedModuleCode = wrapSceneModuleInSafeScope(options.moduleCode);
  const wrappedSyntaxCheck = checkJavaScriptSyntax(wrappedModuleCode);
  if (!wrappedSyntaxCheck.ok) {
    return {
      ok: false,
      faultCode: 'SCENE_SYNTAX_ERROR',
      violations: ['javascript_syntax_error'],
      message: `Wrapped scene script syntax check failed: ${wrappedSyntaxCheck.message}`,
    };
  }

  const bootstrapScript = buildBootstrapSource(options.sessionNonce);
  const scriptBlocks: string[] = [
    bootstrapScript,
    ...runtimes.map((r) => r.source),
    wrappedModuleCode,
  ];

  const safeTitle = (options.title ?? 'Bivvia V3.1 Sandbox Stage')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const renderedScriptTags = scriptBlocks
    .map((block) => `<script>\n${escapeClosingScriptTagPreserveNewlines(block)}\n</script>`)
    .join('\n');

  const srcdoc = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${V31_SANDBOX_CSP}">`,
    `<title>${safeTitle}</title>`,
    '<style>html,body{margin:0;padding:0;overflow:hidden;background:#FAF7F0;font-family:system-ui,-apple-system,sans-serif;}#bivvia-stage-root{width:100%;height:100%;position:relative;}</style>',
    '</head>',
    '<body>',
    `<div id="bivvia-stage-root">${options.stageMarkup ?? ''}</div>`,
    renderedScriptTags,
    '</body>',
    '</html>',
  ].join('\n');

  return {
    ok: true,
    srcdoc,
    csp: V31_SANDBOX_CSP,
    resolvedRuntimes: runtimes.map((r) => r.id),
    scriptBlocks,
  };
}

/**
 * 历史 V1 独立 HTML 场景迁移至统一宿主 Bootstrap 的确定性转换器（用于 `u01` / `u03` / `u09` 回归验证）。
 */
export function migrateV1HtmlToHostModule(rawHtml: string): {
  stageMarkup: string;
  rawScript: string;
  moduleCode: string;
} {
  const scriptMatch = rawHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
  const rawScript = scriptMatch ? scriptMatch[1] : '';

  const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const rawBody = bodyMatch ? bodyMatch[1] : rawHtml;
  const stageMarkup = rawBody.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '').trim();

  const formatted = rawScript
    .replace(/;\s*/g, ';\n')
    .replace(/\{\s*/g, '{\n')
    .replace(/\}\s*/g, '\n}\n')
    .replace(
      /(\/\/[^\n]*?)(?=(?:let\s+|const\s+|var\s+|if\s*\(|for\s*\(|while\s*\(|function\s+|return\b|port\.onmessage))/g,
      '$1\n'
    );

  const handshakePrefixRe =
    /window\.addEventListener\s*\(\s*['"]message['"]\s*,\s*[a-zA-Z0-9_$]+\s*=>\s*\{\s*[\s\S]*?port\.postMessage\s*\(\s*\{\s*type\s*:\s*['"]READY['"][\s\S]*?\}\s*\)\s*;\s*/;
  let coreBody = formatted.replace(handshakePrefixRe, '');

  coreBody = coreBody.replace(/port\.onmessage\s*=\s*[\s\S]*$/m, '');
  coreBody = coreBody
    .replace(/port\.postMessage\s*\([^)]*\)\s*;/g, '')
    .replace(/setTimeout\s*\([\s\S]*?\)\s*;/g, '')
    .replace(/Date\.now\s*\(\s*\)/g, '__timeMs');

  const moduleCode = [
    '(function () {',
    "  'use strict';",
    '  BivviaHost.registerScene(function () {',
    '    var __renderFn = null;',
    '    var __timeMs = 0;',
    '    return {',
    '      mount: function () {',
    coreBody
      .split('\n')
      .map((ln) => '        ' + ln)
      .join('\n'),
    '        if (typeof render === "function") {',
    '          __renderFn = render;',
    '        }',
    '      },',
    '      renderAt: function (timeMs, frameState) {',
    '        __timeMs = timeMs;',
    '        if (__renderFn) {',
    '          var ch = (frameState && frameState.state) ? frameState.state : {};',
    '          var compatState = Object.assign({ time: timeMs / 1000, channels: ch }, ch);',
    '          __renderFn(compatState);',
    '        }',
    '      },',
    '      dispose: function () {',
    '        __renderFn = null;',
    '      }',
    '    };',
    '  });',
    '})();',
  ].join('\n');

  return { stageMarkup, rawScript, moduleCode };
}
