ary afternoon you realize you have actually come quite a long way.</p>
<p>These days I still write code late at night, but I no longer expect every line to be perfect. If it errors, fix it; if it won't be fixed, go to sleep and look again tomorrow — plenty of things that made no sense at the time made sense after a night's sleep. I still stumble my way through life, but I no longer demand that every step be correct.</p>
<p>I am learning to leave myself some "compiling" time: to let a relationship warm up slowly, to let a skill grow slowly, to let myself look like I am making no progress at certain stages. A progress bar that doesn't move doesn't mean the process is hung — maybe it is just running a very long task in the background.</p>
<p>Maybe growth is nothing more than learning to make out, between the black and the white, that vast and gentle grey zone. There are no standard answers there — but there are infinite possibilities.</p>
<p>May you and I both find our own rhythm in the duet of code and life. ✨</p>
<p>Also on this thread: <a href="/article/blog-tech-stack/">Building This Blog End to End: Vue 3 + Django with a Decoupled Front End</a>, and <a href="/article/how-to-choose-ai-coding-tools/">How to Choose an AI Coding Tool: A Full Comparison and Selection Guide</a>.</p>
`,
  },
]

// 列表页、快照和 sitemap 都按这个顺序渲染：新稿在前，和中文站的列表一致。
EN_ARTICLES.sort((a, b) => String(b.date).localeCompare(String(a.date)))

export const EN_BY_SLUG = new Map(EN_ARTICLES.map((a) => [a.slug, a]))
