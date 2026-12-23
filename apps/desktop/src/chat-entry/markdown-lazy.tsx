// Loaded on the first assistant message only (ODL-1076): the Streamdown
// renderer is the reply's cost, not the composer's. Fenced code blocks hand
// off to the vendor lazy highlighter (src/components/chat/shiki-block.tsx:
// highlight-engine + WebAssembly lexer load on the first fence, never for
// prose); nothing here imports the highlighter config or the app's stores.
import { TextMessagePartProvider } from '@assistant-ui/react'
import {
  type StreamdownTextComponents,
  StreamdownTextPrimitive,
  type SyntaxHighlighterProps
} from '@assistant-ui/react-streamdown'
import { lazy, Suspense, useDeferredValue } from 'react'

import { parseMarkdownIntoBlocksCached } from '@/lib/markdown-blocks'

const CachedShikiBlock = lazy(() => import('@/components/chat/shiki-block'))

function CodeBlock({ code, language }: { code: string; language: string }) {
  const lang = (language || 'text').trim() || 'text'

  return (
    <div className="odl-code" data-streamdown="code-block">
      <Suspense
        fallback={
          <pre className="shiki">
            <code>{code}</code>
          </pre>
        }
      >
        <CachedShikiBlock code={code} language={lang} />
      </Suspense>
    </div>
  )
}

const COMPONENTS = {
  SyntaxHighlighter: ({ code, language }: SyntaxHighlighterProps) => <CodeBlock code={code} language={language} />
} as StreamdownTextComponents

const parseSettledMarkdownIntoBlocks = (markdown: string) => parseMarkdownIntoBlocksCached(markdown, false)

export function MarkdownRow({ streaming, text }: { streaming: boolean; text: string }) {
  // The workspace surface's split (markdown-text.tsx): render the deferred
  // text so a streaming flush does not run the markdown parse at urgent
  // priority, and split blocks through the shared cache so a growing reply
  // re-lexes only its tail and settled blocks keep their identities.
  const deferred = useDeferredValue(text)
  const running = streaming && deferred === text

  return (
    <TextMessagePartProvider isRunning={running} text={deferred}>
      <StreamdownTextPrimitive
        components={COMPONENTS}
        lineNumbers={false}
        mode="streaming"
        parseIncompleteMarkdown={false}
        parseMarkdownIntoBlocksFn={running ? parseMarkdownIntoBlocksCached : parseSettledMarkdownIntoBlocks}
      />
    </TextMessagePartProvider>
  )
}
