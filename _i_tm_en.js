
  {
    slug: 'test-manage-system-vue-django',
    zhSlug: 'test-manage-system-vue-django',
    topicSlug: 'projects',
    title: 'Building a Test Management System from Scratch: A Vue 3 + Django Full-Stack Walkthrough',
    excerpt: 'A full-stack test management platform for QA teams, built with Vue 3, Element Plus, Django REST Framework, and PostgreSQL — covering test cases, plans, runs, defects, and role-based permissions end to end.',
    date: '2026-07-03',
    readingTime: 14,
    html: `
<h1>Building a Test Management System from Scratch: A Vue 3 + Django Full-Stack Walkthrough</h1>
<h2>Introduction</h2>

In software development, testing is where quality is won or lost. Yet plenty of teams still manage test cases in Excel spreadsheets and sync defect status through a WeChat group — slow, and prone to gaps and mistakes.

The <strong>Test Management System</strong> I want to walk through today is a full-stack platform built specifically for QA teams. It uses <strong>Vue 3</strong> for the front end and <strong>Django</strong> for the back end, and it covers the entire lifecycle: test case management, test plans, execution tracking, defect management, and team collaboration.
<blockquote>

Repository: <a href="https://github.com/zhoujungis/test_manage_system" rel="noopener noreferrer" target="_blank">github.com/zhoujungis/test_manage_system</a>
</blockquote>
<hr>
<h2>1. What does this system actually do?</h2>

A diagram makes it easier to picture:
<div class="codehilite"><pre><span></span><code>                          Test Management System
 ┌─────────────────────────────────────────────────────────────┐
 │                                                             │
 │  📋 Case Management     📅 Test Planning    🔧 Execution     │
 │  ┌──────────────┐      ┌──────────────┐    ┌──────────────┐ │
 │  │ Write cases  │ ──▶  │ Build a plan │ ──▶│ Run the tests│ │
 │  │ Import Excel │      │ Order the    │    │ Log results  │ │
 │  └──────────────┘      └──────────────┘    └──────────────┘ │
 │                                                    │        │
 │                          ┌─────────────────────────┘        │
 │                          ▼                                  │
 │  🐛 Defect Management   📊 Dashboards       👥 Teamwork     │
 │  ┌──────────────┐      ┌──────────────┐    ┌──────────────┐ │
 │  │ File bugs    │      │ Metrics board│    │ Multiple     │ │
 │  │ Track status │      │ Chart insight│    │ roles & ACLs │ │
 │  └──────────────┘      └──────────────┘    └──────────────┘ │
 │                                                             │
 └─────────────────────────────────────────────────────────────┘
</code></pre></div>

Put simply: <strong>everything your test work currently keeps in spreadsheets and chat threads moves into one purpose-built web system</strong> — write cases, hand out tasks, test features, file bugs, read reports. One place for all of it.
<hr>
<h2>What is this system built with?</h2>

The project uses the most mainstream full-stack stack available today:
<table>
<thead>
<tr>
<th>Layer</th>
<th>Technology</th>
<th>Why this choice</th>
</tr>
</thead>
<tbody>
<tr>
<td><strong>Front-end framework</strong></td>
<td>Vue 3</td>
<td>Reactive data binding and component-based development</td>
</tr>
<tr>
<td><strong>Build tool</strong></td>
<td>Vite 8+</td>
<td>Instant cold start and HMR during development</td>
</tr>
<tr>
<td><strong>UI component library</strong></td>
<td>Element Plus</td>
<td>Mature desktop components with solid Chinese localization</td>
</tr>
<tr>
<td><strong>State management</strong></td>
<td>Pinia 3</td>
<td>The officially recommended store for Vue 3, with a lean API</td>
</tr>
<tr>
<td><strong>Routing</strong></td>
<td>Vue Router 4</td>
<td>SPA page navigation</td>
</tr>
<tr>
<td><strong>Back-end framework</strong></td>
<td>Django 4.2</td>
<td>Batteries-included ORM, admin, and auth</td>
</tr>
<tr>
<td><strong>API</strong></td>
<td>Django REST Framework</td>
<td>Fast to build RESTful APIs</td>
</tr>
<tr>
<td><strong>Authentication</strong></td>
<td>SimpleJWT</td>
<td>Stateless JWT tokens</td>
</tr>
<tr>
<td><strong>Database</strong></td>
<td>PostgreSQL</td>
<td>Production-grade relational database</td>
</tr>
</tbody>
</table>

You can sum it up as: <strong>Vue 3 + Element Plus</strong> for the skin, <strong>Django + DRF</strong> for the skeleton, <strong>JWT + PostgreSQL</strong> for the bloodstream.
<hr>
<h2>3. Four roles, each with its own job</h2>

The system defines four roles, and each one sees a different slice of the product:
<div class="codehilite"><pre><span></span><code>┌───────────────────────────────────────────────────────────┐
│  Role permission pyramid                                  │
│                                                           │
│       ┌──────────┐                                        │
│       │  Admin   │  system + users + permission setup     │
│       │ (Admin)  │  &quot;I hold every key&quot;                    │
│       └────┬─────┘                                        │
│            │                                              │
│       ┌────▼─────┐                                        │
│       │Developer │  case library CRUD + projects + runs   │
│       │(Developer│  &quot;I maintain the case library&quot;         │
│       └────┬─────┘                                        │
│            │                                              │
│       ┌────▼─────┐                                        │
│       │  Tester  │  join projects + read cases + run      │
│       │ (Tester) │  &quot;I execute the tests&quot;                 │
│       └────┬─────┘                                        │
│            │                                              │
│       ┌────▼─────┐                                        │
│       │  Viewer  │  read only, no writes                  │
│       │ (Viewer) │  &quot;I am just looking&quot;                   │
│       └──────────┘                                        │
│                                                           │
└───────────────────────────────────────────────────────────┘
</code></pre></div>

Every permission is <strong>fine-grained</strong>. Same "view the case library" capability — can you read it but not change it? Then you are a Tester. Can you also create, update, and delete? Then you are a Developer. Each capability is an independent switch that can be combined freely.
<h3>Security measures</h3>
<ul>
<li>📧 Sign-up is restricted to <code>@glazero.com</code> email addresses</li>
<li>🔑 Passwords are stored hashed, and login requires a verification code</li>
<li>⏱️ Access tokens are valid for 1 hour; refresh tokens renew automatically for 8 hours</li>
<li>🚦 The login and code-sending endpoints are rate limited</li>
</ul>
<hr>
<h2>4. A closer look at the ten functional modules</h2>
<h3>4.1 Authentication — badge in before you go anywhere</h3>

The registration flow is deliberately strict:
<div class="codehilite"><pre><span></span><code><span class="n">User enters email</span><span class="w"> </span><span class="p">(</span><span class="nv">@glazero</span><span class="p">.</span><span class="n">com</span><span class="p">)</span>
<span class="w">        </span><span class="err">│</span>
<span class="w">        </span><span class="err">▼</span>
<span class="w">  </span><span class="n">Validate email format</span><span class="w"> </span><span class="o">+</span><span class="w"> </span><span class="n">check domain allowlist</span>
<span class="w">        </span><span class="err">│</span>
<span class="w">        </span><span class="err">▼</span>
<span class="w">  </span><span class="n">Send verification code to email</span>
<span class="w">        </span><span class="err">│</span>
<span class="w">        </span><span class="err">▼</span>
<span class="w">  </span><span class="n">Enter the code</span><span class="w"> </span><span class="o">+</span><span class="w"> </span><span class="n">set a password</span>
<span class="w">        </span><span class="err">│</span>
<span class="w">        </span><span class="err">▼</span>
<span class="w">  </span><span class="n">Registered</span><span class="w"> </span><span class="err">→</span><span class="w"> </span><span class="n">assign default role</span>
<span class="w">        </span><span class="err">│</span>
<span class="w">        </span><span class="err">▼</span>
<span class="w">  </span><span class="n">Log in</span><span class="w"> </span><span class="err">→</span><span class="w"> </span><span class="n">fetch</span><span class="w"> </span><span class="n">JWT</span><span class="w"> </span><span class="n">token</span><span class="w"> </span><span class="err">→</span><span class="w"> </span><span class="n">enter the system</span>
</code></pre></div>

The user model pairs Django's built-in <code>auth.User</code> with a <code>UserProfile</code> extension:
<div class="codehilite"><pre><span></span><code><span class="c1"># accounts/models.py — the actual shape of the code</span>
<span class="kn">from</span><span class="w"> </span><span class="nn">django.contrib.auth.models</span><span class="w"> </span><span class="kn">import</span> <span class="n">User</span>

<span class="k">class</span><span class="w"> </span><span class="nc">UserProfile</span><span class="p">(</span><span class="n">models</span><span class="o">.</span><span class="n">Model</span><span class="p">):</span>
    <span class="n">user</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">OneToOneField</span><span class="p">(</span><span class="n">User</span><span class="p">,</span> <span class="n">on_delete</span><span class="o">=</span><span class="n">models</span><span class="o">.</span><span class="n">CASCADE</span><span class="p">,</span>
                                <span class="n">related_name</span><span class="o">=</span><span class="s1">&#39;profile&#39;</span><span class="p">)</span>
    <span class="n">role</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">CharField</span><span class="p">(</span><span class="n">max_length</span><span class="o">=</span><span class="mi">20</span><span class="p">,</span> <span class="n">default</span><span class="o">=</span><span class="s1">&#39;tester&#39;</span><span class="p">,</span>
        <span class="n">choices</span><span class="o">=</span><span class="p">[(</span><span class="s1">&#39;admin&#39;</span><span class="p">,</span><span class="s1">&#39;Admin&#39;</span><span class="p">),(</span><span class="s1">&#39;tester&#39;</span><span class="p">,</span><span class="s1">&#39;Tester&#39;</span><span class="p">),</span>
                 <span class="p">(</span><span class="s1">&#39;developer&#39;</span><span class="p">,</span><span class="s1">&#39;Developer&#39;</span><span class="p">),(</span><span class="s1">&#39;viewer&#39;</span><span class="p">,</span><span class="s1">&#39;Viewer&#39;</span><span class="p">)])</span>
    <span class="n">phone</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">CharField</span><span class="p">(</span><span class="n">max_length</span><span class="o">=</span><span class="mi">20</span><span class="p">,</span> <span class="n">blank</span><span class="o">=</span><span class="kc">True</span><span class="p">)</span>
    <span class="n">can_access_projects</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">BooleanField</span><span class="p">(</span><span class="n">default</span><span class="o">=</span><span class="kc">True</span><span class="p">)</span>
    <span class="n">can_access_testcase_library</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">BooleanField</span><span class="p">(</span><span class="n">default</span><span class="o">=</span><span class="kc">True</span><span class="p">)</span>
    <span class="n">can_manage_testcase_library</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">BooleanField</span><span class="p">(</span><span class="n">default</span><span class="o">=</span><span class="kc">True</span><span class="p">)</span>
    <span class="n">can_access_my_projects</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">BooleanField</span><span class="p">(</span><span class="n">default</span><span class="o">=</span><span class="kc">True</span><span class="p">)</span>
</code></pre></div>

Default permissions are derived from the role at registration time — the <code>ROLE_DEFAULT_PERMISSIONS</code> dict defines which feature switches each of the four roles (admin, tester, developer, viewer) gets out of the box.
<h3>4.2 Project management — creating the workspace</h3>

Every test project carries its full context:
<div class="codehilite"><pre><span></span><code>Project
├── Basics: name, description, product line (camera / doorbell)
├── Status: active / archived
├── Members
│   ├── Leader (owner)
│   ├── Tester
│   └── Developer
├── Module tree
│   ├── 📁 Video features
│   │   ├── 📄 Live preview
│   │   └── 📄 Video playback
│   └── 📁 Audio features
│       └── 📄 Two-way talk
└── Task management
    ├── Test rounds
    ├── Priority
    └── Due date
</code></pre></div>

The neat part here is the <strong>module tree</strong> — a self-referencing <code>parent</code> foreign key in Django gives you unlimited nesting:
<div class="codehilite"><pre><span></span><code><span class="k">class</span><span class="w"> </span><span class="nc">Module</span><span class="p">(</span><span class="n">models</span><span class="o">.</span><span class="n">Model</span><span class="p">):</span>
    <span class="n">project</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">ForeignKey</span><span class="p">(</span><span class="n">Project</span><span class="p">,</span> <span class="n">on_delete</span><span class="o">=</span><span class="n">models</span><span class="o">.</span><span class="n">CASCADE</span><span class="p">)</span>
    <span class="n">name</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">CharField</span><span class="p">(</span><span class="n">max_length</span><span class="o">=</span><span class="mi">100</span><span class="p">)</span>
    <span class="n">parent</span> <span class="o">=</span> <span class="n">models</span><span class="o">.</span><span class="n">ForeignKey</span><span class="p">(</span><span class="s1">&#39;self&#39;</span><span class="p">,</span> <span class="n">null</span><span class="o">=</span><span class="kc">True</span><span class="p">,</span> <span class="n">blank</span><span class="o">=</span><span class="kc">True</span><span class="p">,</span>
                               <span class="n">on_delete</span><span class="o">=</span><span class="n">models</span><span class="o">.</span><span class="n">CASCADE</span><span class="p">)</span>
    <span class="c1"># parent is None → root module</span>
    <span class="c1"># parent points at another Module → child module</span>
</code></pre></div>

<h3>4.3 Test case management — the heart of it all</h3>

The case library is the core of the system, organized by product line (camera / doorbell):
<div class="codehilite"><pre><span></span><code>Test case structure
┌────────────────────────────────────────────────┐
│  Title: verify the camera switches to night     │
│         vision automatically                    │
│  Priority: P1 (high)                            │
│  Type: functional test                          │
│  Status: enabled                                │
│  Precondition: ambient light sensor works       │
│  ┌──────────────────────────────────────────┐   │
│  │  Step 1                                  │   │
│  │  Action: put the camera in a dark room   │   │
│  │  Expected: switches to night vision      │   │
│  ├──────────────────────────────────────────┤   │
│  │  Step 2                                  │   │
│  │  Action: shine a flashlight at the lens  │   │
│  │  Expected: switches back to day mode     │   │
│  └──────────────────────────────────────────┘   │
└────────────────────────────────────────────────┘
</code></pre></div>

Bulk import is where it really earns its keep — a single Django command pulls every case out of an Excel file:
<div class="codehilite"><pre><span></span><code>python<span class="w"> </span>manage.py<span class="w"> </span>import_camera_cases<span class="w"> </span>camera_cases.xlsx
</code></pre></div>

It detects the column headers, groups worksheets into modules by sheet name, and numbers the steps for you.
<h3>4.4 Assigning and executing cases — getting tests running</h3>

How does a case turn into a test task? Follow the flow:
<div class="codehilite"><pre><span></span><code>Case Library
    │
    │  Assign
    ▼
Project → Task → Member
    │
    │  Execute
    ▼
┌──────────────────────────────────┐
│  Status:                         │
│  ⬜ Pending (pending)             │
│  ✅ Passed (passed)               │
│  ❌ Failed (failed)               │
│  ⬛ Not applicable (not_applicable)│
│  ⬜ Not tested (not_tested)       │
└──────────────────────────────────┘
    │
    │  Approve
    ▼
  Leader review → approve / reject in bulk
</code></pre></div>

Every execution result supports <strong>attachments</strong> (up to 15MB) — screenshots, logs, and so on. Leaders can <strong>approve in bulk</strong> instead of clicking through one by one.
<h3>4.5 Test plans — plan first, run later</h3>

A test plan is essentially a shopping cart: pick cases out of the library and put them in order.
<div class="codehilite"><pre><span></span><code>Test Plan
├── Name: Camera V2.0 regression plan
├── Project: smart camera project
├── Window: 2024-01-15 ~ 2024-01-30
├── Status: draft → active → completed
└── Case list (drag to reorder)
    ├── ① Verify device boot time
    ├── ② Verify video stream stability
    ├── ③ Verify night-vision switching
    └── ④ Verify motion detection alerts
</code></pre></div>

<h3>4.6 Test runs — time to test</h3>

Create a test run from a plan and the system <strong>generates every pending item for you</strong>:
<div class="codehilite"><pre><span></span><code>Test Run #42 (from the plan &quot;Camera V2.0 regression&quot;)
Status: running
┌──────┬───────────────────────────────┬────────┬───────────────┐
│  #   │ Case                          │ Result │ Notes         │
├──────┼───────────────────────────────┼────────┼───────────────┤
│  1   │ Verify device boot time       │  ✅    │               │
│  2   │ Verify video stream stability │  ❌    │ flaky tearing │
│  3   │ Verify night-vision switching │  ⏸️    │ env limited   │
│  4   │ Verify motion detection alerts│  ⬜    │               │
└──────┴───────────────────────────────┴────────┴───────────────┘
Progress: 1/4 passed │ 1/4 failed │ 1/4 blocked
</code></pre></div>

<h3>4.7 Defect tracking — the life of a bug</h3>

Found a problem while executing tests? File a defect right there:
<div class="codehilite"><pre><span></span><code>Defect lifecycle
┌──────────┐    ┌─────────────┐    ┌──────────┐    ┌──────────┐
│   Open   │───▶│In Progress  │───▶│ Resolved │───▶│  Closed  │
│    New   │    │  Being fixed│    │   Fixed  │    │  Closed  │
└──────────┘    └─────────────┘    └──────────┘    └──────────┘
       ▲                              │               │
       └──────────────────────────────┘               │
                  reopened                            │
</code></pre></div>

Each defect record contains:
- <strong>Title &amp; description</strong> — what is broken
- <strong>Severity</strong> — from S0 (worst / blocking) to S4 (minor / suggestion)
- <strong>Related project</strong> — which project the problem belongs to
- <strong>Related test result</strong> — which test run surfaced it
- <strong>Assignee</strong> — who is fixing it
<h3>4.8 Home page — the feature launcher</h3>

The landing page after login is a <strong>feature launcher</strong> that renders a different set of cards depending on the current user's permissions:
<div class="codehilite"><pre><span></span><code>┌──────────────────────────────────────────────┐
│              Test Management System          │
│              Pick a module to get started    │
│                                              │
│  ┌────────────────────────────────────────┐  │
│  │  📋 Test case library                  │  │
│  │  Camera, doorbell, and other shared    │  │
│  │  cases, organized by product line      │  │
│  └────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────┐  │
│  │  📁 Project management                 │  │
│  │  Create projects, manage modules,      │  │
│  │  plans, runs, and defects              │  │
│  └────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────┐  │
│  │  👤 My projects                        │  │
│  │  Browse the projects you are on and    │  │
│  │  execute the tasks assigned to you     │  │
│  └────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────┐  │
│  │  ⚙️ Permission management (admins only)│  │
│  │  Configure feature access for          │  │
│  │  non-admin users                       │  │
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
</code></pre></div>

Four cards, four core modules. Each card has its own gradient icon and lifts slightly on hover. How many cards you see depends on your role — a plain tester never sees "Permission management", and anyone without case-library access does not see the first card at all.
<h3>4.9 Statistics — data aggregation at the API layer</h3>

Beyond the launcher page, the <code>dashboard</code> app exposes a <strong>stats API</strong> (<code>GET /api/dashboard/stats/</code>) that other pages and external tools can call:
<ul>
<li><code>total_projects</code>, <code>total_testcases</code>, <code>total_testplans</code>, <code>total_testruns</code> — the four top-level counters</li>
<li><code>results</code> — result distribution (passed/failed/blocked/skipped/pending) plus the pass rate</li>
<li><code>defects</code> — defect counts (total/open/resolved)</li>
<li><code>priority_distribution</code> — case priority distribution (how many sit at each of P0-P4)</li>
<li><code>type_distribution</code> — case type distribution (functional/API/UI/performance)</li>
<li><code>recent_runs</code> — the five most recent runs</li>
</ul>

A <code>project_id</code> parameter scopes everything to a single project. The endpoint uses Django ORM's <code>aggregate</code> together with conditional <code>Count</code> to compute every statistic in a <strong>single query</strong>, which keeps it fast.
<h3>4.10 Admin console — keeping hold of the whole picture</h3>

Features reserved for the Admin role:
<ul>
<li><strong>User management</strong> — create, delete, and list users</li>
<li><strong>Permission configuration</strong> — fine-tune each person's role and permission switches</li>
<li>Non-admin users <strong>cannot change their own permissions</strong> (a deliberate security decision)</li>
</ul>
<h3>4.10 Excel batch import — the migration workhorse</h3>
<div class="codehilite"><pre><span></span><code><span class="c1"># one command turns Excel into test cases</span>
python<span class="w"> </span>manage.py<span class="w"> </span>import_camera_cases<span class="w"> </span>camera_cases.xlsx
</code></pre></div>

What it works out on its own:
- Detects column headers (both the standard layout and its variants)
- Worksheet name → module grouping
- Numbers the test steps automatically
- Skips the header row
<hr>
<h2>How do the database tables relate?</h2>
<div class="codehilite"><pre><span></span><code>User ──1:1──▶ UserProfile (role, permissions)
  │
  │  (many-to-many, through ProjectMember)
  ▼
Project ──1:N──▶ Module (self-referencing tree)
  │   │
  │   └──1:N──▶ ProjectTask
  │                │
  │                └──1:N──▶ TestCaseAssignment
  │                             │
  │                             └──1:N──▶ AssignmentAttachment
  │
  └──1:N──▶ TestPlan ──1:N──▶ TestPlanCase
                │                 │
                │                 └──(references TestCase)
                │
                └──1:N──▶ TestRun ──1:N──▶ TestResult
                                              │
                                              └──1:N──▶ Defect

TestCase ──1:N──▶ TestCaseStep
</code></pre></div>

The key design decisions:
- <strong>One-to-many</strong> relations run through the whole schema, which keeps the structure easy to follow
- A <strong>self-referencing Module</strong> delivers an arbitrarily deep tree
- <strong>Defect ↔ TestResult</strong> is an optional link, so every bug traces back to the test that found it
- <code>select_related</code> / <code>prefetch_related</code> keep query counts under control
<hr>
<h2>6. How the decoupled front end and back end are organized</h2>
<h3>Back end: a standard Django layout</h3>
<div class="codehilite"><pre><span></span><code>backend/
├── config/              # project configuration
│   ├── settings.py      # database, JWT, CORS, and so on
│   └── urls.py          # root URLconf
├── apps/                # business apps
│   ├── accounts/        # users, roles, permissions
│   ├── projects/        # project management
│   ├── testcases/       # test case management
│   ├── testplans/       # test plans
│   ├── testruns/        # test execution
│   └── defects/         # defect management
├── manage.py
└── requirements.txt
</code></pre></div>

<h3>Front end: modular Vue 3 components</h3>
<div class="codehilite"><pre><span></span><code>frontend/src/
├── api/           # Axios wrappers (one file per module)
├── views/         # page-level components
│   ├── LoginView.vue
│   ├── HomeView.vue       # data dashboard
│   ├── ProjectListView.vue
│   ├── TestCaseManagementView.vue
│   └── MyTestExecuteView.vue
├── components/    # reusable components
├── stores/        # Pinia state management
├── router/        # route config (including navigation guards)
├── composables/   # composable functions
└── utils/         # helper functions
</code></pre></div>

<h3>API design: RESTful</h3>

The two halves talk over a RESTful API and authenticate with JWT:
<div class="codehilite"><pre><span></span><code><span class="err">Client request</span><span class="w">                          </span><span class="n">Django</span><span class="w"> </span><span class="err">backend</span>
<span class="w">    </span><span class="err">│</span><span class="w">                                   </span><span class="err">│</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="n">POST</span><span class="w"> </span><span class="o">/</span><span class="n">api</span><span class="o">/</span><span class="n">auth</span><span class="o">/</span><span class="n">login</span><span class="o">/</span><span class="w">            </span><span class="err">│</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="p">{</span><span class="s2">&quot;email&quot;</span><span class="err">:</span><span class="s2">&quot;...&quot;</span><span class="p">,</span><span class="s2">&quot;password&quot;</span><span class="err">:</span><span class="s2">&quot;...&quot;</span><span class="p">}</span><span class="w">  </span><span class="err">│</span>
<span class="w">    </span><span class="err">│</span><span class="w"> </span><span class="err">─────────────────────────────────▶│</span>
<span class="w">    </span><span class="err">│</span><span class="w">                                   </span><span class="err">│</span><span class="w"> </span><span class="err">verify password</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="p">{</span><span class="s2">&quot;access&quot;</span><span class="err">:</span><span class="s2">&quot;...&quot;</span><span class="p">,</span><span class="s2">&quot;refresh&quot;</span><span class="err">:</span><span class="s2">&quot;...&quot;</span><span class="p">}</span><span class="w">  </span><span class="err">│</span><span class="w"> </span><span class="err">return</span><span class="w"> </span><span class="n">tokens</span>
<span class="w">    </span><span class="err">│</span><span class="w"> </span><span class="err">◀─────────────────────────────────│</span>
<span class="w">    </span><span class="err">│</span><span class="w">                                   </span><span class="err">│</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="n">GET</span><span class="w"> </span><span class="o">/</span><span class="n">api</span><span class="o">/</span><span class="n">testcases</span><span class="o">/</span><span class="err">?</span><span class="n">product_line</span><span class="o">=</span><span class="nb">camera</span><span class="o">&amp;</span><span class="n">page</span><span class="o">=</span><span class="mi">1</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="n">Authorization</span><span class="err">:</span><span class="w"> </span><span class="n">Bearer</span><span class="w"> </span><span class="p">&lt;</span><span class="n">token</span><span class="p">&gt;</span><span class="w">    </span><span class="err">│</span>
<span class="w">    </span><span class="err">│</span><span class="w"> </span><span class="err">─────────────────────────────────▶│</span>
<span class="w">    </span><span class="err">│</span><span class="w">                                   </span><span class="err">│</span><span class="w"> </span><span class="err">permission check</span>
<span class="w">    </span><span class="err">│</span><span class="w">  </span><span class="p">{</span><span class="s2">&quot;count&quot;</span><span class="err">:</span><span class="mi">326</span><span class="p">,</span><span class="s2">&quot;results&quot;</span><span class="err">:</span><span class="p">[</span><span class="o">...</span><span class="p">]}</span><span class="w">    </span><span class="err">│</span><span class="w"> </span><span class="err">query data</span>
<span class="w">    </span><span class="err">│</span><span class="w"> </span><span class="err">◀─────────────────────────────────│</span>
</code></pre></div>

A consistent response envelope:
<div class="codehilite"><pre><span></span><code><span class="c1">// paginated response</span>
<span class="p">{</span>
<span class="w">  </span><span class="nt">&quot;count&quot;</span><span class="p">:</span><span class="w"> </span><span class="mi">326</span><span class="p">,</span>
<span class="w">  </span><span class="nt">&quot;next&quot;</span><span class="p">:</span><span class="w"> </span><span class="s2">&quot;http://...api/testcases/?page=2&quot;</span><span class="p">,</span>
<span class="w">  </span><span class="nt">&quot;previous&quot;</span><span class="p">:</span><span class="w"> </span><span class="kc">null</span><span class="p">,</span>
<span class="w">  </span><span class="nt">&quot;results&quot;</span><span class="p">:</span><span class="w"> </span><span class="p">[</span>
<span class="w">    </span><span class="p">{</span>
<span class="w">      </span><span class="nt">&quot;id&quot;</span><span class="p">:</span><span class="w"> </span><span class="mi">1</span><span class="p">,</span>
<span class="w">      </span><span class="nt">&quot;title&quot;</span><span class="p">:</span><span class="w"> </span><span class="s2">&quot;Verify the camera switches to night vision automatically&quot;</span><span class="p">,</span>
<span class="w">      </span><span class="nt">&quot;priority&quot;</span><span class="p">:</span><span class="w"> </span><span class="s2">&quot;P1&quot;</span><span class="p">,</span>
<span class="w">      </span><span class="nt">&quot;status&quot;</span><span class="p">:</span><span class="w"> </span><span class="s2">&quot;enabled&quot;</span><span class="p">,</span>
<span class="w">      </span><span class="nt">&quot;steps&quot;</span><span class="p">:</span><span class="w"> </span><span class="p">[</span><span class="err">...</span><span class="p">]</span>
<span class="w">    </span><span class="p">}</span>
<span class="w">  </span><span class="p">]</span>
<span class="p">}</span>
</code></pre></div>

<hr>
<h2>7. Getting started</h2>
<h3>Requirements</h3>
<ul>
<li>Python 3.13+</li>
<li>Node.js 18+</li>
<li>PostgreSQL (production) / SQLite (development)</li>
</ul>
<h3>Three steps to boot</h3>

<strong>Step 1: start the back end</strong>
<div class="codehilite"><pre><span></span><code>git<span class="w"> </span>clone<span class="w"> </span>https://github.com/zhoujungis/test_manage_system.git
<span class="nb">cd</span><span class="w"> </span>test_manage_system/backend

<span class="c1"># configure environment variables</span>
cp<span class="w"> </span>.env.example<span class="w"> </span>.env
<span class="c1"># edit .env: database connection, SECRET_KEY, email settings</span>

pip<span class="w"> </span>install<span class="w"> </span>-r<span class="w"> </span>requirements.txt
python<span class="w"> </span>manage.py<span class="w"> </span>migrate
python<span class="w"> </span>manage.py<span class="w"> </span>createsuperuser<span class="w">   </span><span class="c1"># create an admin user</span>
python<span class="w"> </span>manage.py<span class="w"> </span>runserver<span class="w"> </span><span class="m">0</span>.0.0.0:8000
</code></pre></div>

<strong>Step 2: start the front end</strong>
<div class="codehilite"><pre><span></span><code><span class="nb">cd</span><span class="w"> </span>test_manage_system/frontend
npm<span class="w"> </span>install
npm<span class="w"> </span>run<span class="w"> </span>dev
<span class="c1"># open http://localhost:5173 in your browser</span>
</code></pre></div>

<strong>Step 3: start using it</strong>
<ol>
<li>Log in with the admin account</li>
<li>Create a project → add members → build the module tree</li>
<li>Write test cases, or import them from Excel</li>
<li>Create a test plan → run the tests → file defects</li>
</ol>
<hr>
<h2>8. Project highlights</h2>
<table>
<thead>
<tr>
<th>Highlight</th>
<th>What it means</th>
</tr>
</thead>
<tbody>
<tr>
<td>🎯 <strong>Full test lifecycle</strong></td>
<td>Cases → plans → runs → defects, a closed loop</td>
</tr>
<tr>
<td>🔐 <strong>Fine-grained permissions</strong></td>
<td>Four roles plus independent switches, combined freely</td>
</tr>
<tr>
<td>📊 <strong>Visual dashboards</strong></td>
<td>Project stats, defect trends, and progress at a glance</td>
</tr>
<tr>
<td>📥 <strong>Bulk Excel import</strong></td>
<td>One Django command migrates your historical cases</td>
</tr>
<tr>
<td>🌲 <strong>Tree-shaped modules</strong></td>
<td>Unlimited nesting that mirrors the product structure</td>
</tr>
<tr>
<td>📎 <strong>Attachment support</strong></td>
<td>Attach screenshots and logs to any execution result</td>
</tr>
<tr>
<td>✅ <strong>Approval workflow</strong></td>
<td>Leaders review test results and act in bulk</td>
</tr>
<tr>
<td>🛡️ <strong>Security by design</strong></td>
<td>Dual JWTs, email domain restriction, rate limiting</td>
</tr>
<tr>
<td>🎨 <strong>Element Plus UI</strong></td>
<td>A polished enterprise interface that works well with Chinese</td>
</tr>
<tr>
<td>📱 <strong>Responsive layout</strong></td>
<td>A smooth desktop experience</td>
</tr>
</tbody>
</table>
<hr>
<h2>9. Wrap-up</h2>

This test management system is a textbook example of <strong>how a full-stack web application should be put together</strong>:
<ol>
<li><strong>Front end</strong> — Vue 3 + Element Plus for the interface, Pinia for state, Vue Router for navigation</li>
<li><strong>Back end</strong> — Django + DRF for the RESTful API and JWTs for stateless authentication</li>
<li><strong>Data layer</strong> — PostgreSQL for production reliability, with the Django ORM keeping database work simple</li>
<li><strong>Permission system</strong> — designed at fine granularity, from role all the way down to individual feature switches, balancing safety against flexibility</li>
</ol>

The code is clearly organized and thoroughly commented, which makes it a great reference project for learning full-stack Vue 3 + Django development. Whether you are a front-end developer curious about the back end or a back-end developer who wants to learn the front end, there is something practical in here for you.
<blockquote>

📂 Repository: <a href="https://github.com/zhoujungis/test_manage_system" rel="noopener noreferrer" target="_blank">github.com/zhoujungis/test_manage_system</a>

⭐ If you find it useful, a star is always welcome!
</blockquote>
<hr>

<em>This article is based on the full requirements specification and code structure of the test_manage_system project, covering the system architecture, functional modules, database design, and front-end/back-end interaction.</em>

Further reading along the same thread: <a href="/article/blog-tech-stack/">Building This Blog: A Deep Dive into the Vue 3 + Django Decoupled Stack</a>, <a href="/article/halo-music-square-architecture/">Inside Halo Music Square: A Multi-Source Online Music App</a>.
`,
  },