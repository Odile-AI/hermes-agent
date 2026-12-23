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
import { lazy, Suspense } from 'react'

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

export function MarkdownRow({ streaming, text }: { streaming: boolean; text: string }) {
  return (
    <TextMessagePartProvider isRunning={streaming} text={text}>
      <StreamdownTextPrimitive components={COMPONENTS} lineNumbers={false} mode="streaming" />
    </TextMessagePartProvider>
  )
}
