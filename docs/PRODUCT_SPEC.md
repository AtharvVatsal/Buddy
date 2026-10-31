BUDDY — The Intelligence Layer for AI-Powered Coding
Product concept defined
Local-first architecture
BUDDYBUDDY — The Intelligence Layer for AI-Powered Coding
Product concept defined
Local-first architecture
BUDDY
Your coding agent's memory, map and mission control.
Understand Anything Deep Dive: Codebase Knowledge Graphs That Teach Developers and AI Agents
agentpedia.codes
Product Requirements Document + Software Requirements Specification + System Design Blueprint
Document version: 1.0
Product type: AI-powered developer productivity and coding-agent intelligence platform
Primary integrations: Claude Code and OpenAI Codex
Initial deployment: Local application running on the developer's computer
Intended audience: Individual developers initially, with teams and engineering organisations as future users.
I am going to treat this as the foundational specification for the product, not just a brainstorm or a list of features.
One important decision: Buddy is not going to be another AI coding assistant. It will work alongside coding assistants and make them more useful by providing the things they currently don't give developers in one coherent, visual experience: long-term project memory, codebase understanding, historical context, development activity visibility and change-risk intelligence.
The goal is that a developer can keep Claude Code or Codex open in their terminal, work as usual, and have Buddy running alongside them as a visually rich control centre.
I have also made one deliberate scope decision: we will build a strong, useful foundation first. We will not pretend that every advanced AI feature needs to exist in version one. Some things will be deterministic initially and become ML-powered as Buddy collects enough meaningful data.
PART 1 — UNDERSTANDING THE PRODUCT FROM ZERO
1.1 What exactly is Buddy?
Imagine you are developing a fairly large application using Claude Code.
You have been working on it for three months.
During that time:
You have made hundreds of code changes.
You have solved dozens of bugs.
You have made architectural decisions.
You have experimented with different libraries.
You have rejected certain approaches.
You have changed database schemas.
You have worked with multiple branches.
You have started and stopped many Claude sessions.
You have probably forgotten why some parts of the application were implemented in a particular way.
Now imagine opening a fresh Claude Code session.
You say:
Add Google OAuth authentication to my application.
Claude begins examining your repository and proposes an implementation.
But it doesn't know that three weeks ago you explicitly decided to keep your existing JWT-based authentication architecture because of a compatibility requirement.
It doesn't know that an earlier attempt at a similar change broke your middleware.
It doesn't necessarily know that four other services depend on the authentication module.
It may understand the code currently in front of it, but it lacks access to all the important historical context that makes your project unique.
This is the problem Buddy solves.
Buddy acts as an external intelligence layer that continuously builds an understanding of your project.
It remembers important information, understands relationships between components, tracks development sessions and provides relevant context whenever you or your coding agent need it.
Think of it this way:
Without Buddy
With Buddy
Agent starts with limited historical context
Agent can retrieve relevant project history
Important decisions get forgotten
Decisions are stored and searchable
You manually investigate dependencies
Buddy visualises the relationships
Past debugging lessons disappear into chat history
Debugging knowledge becomes reusable
Difficult to understand what an agent changed
Visual development timeline
Impact of a proposed change is unclear
Change impact and risk explanations
Knowledge is spread across files and sessions
One central project knowledge centre

Buddy is essentially a long-term memory and intelligence system for your software projects.
1.2 What Buddy is NOT
It is equally important to understand what we are not building.
Buddy is not:
A replacement for Claude Code.
A replacement for Codex.
Another conversational chatbot.
A basic code editor.
A GitHub alternative.
A generic code-review application.
A tool that automatically changes code without your permission.
A service that needs to receive your entire repository on a remote server.
Your existing coding agent remains responsible for understanding instructions, generating code and executing development tasks.
Buddy provides supporting intelligence.
For example:
YOU
 │
 │ "Implement OAuth login"
 ▼
CLAUDE CODE
 │
 │ Before implementation:
 │
 │ "Buddy, what should I know
 │  about this authentication system?"
 │
 ▼
BUDDY
 │
 ├── Existing architecture
 ├── Previous decisions
 ├── Relevant debugging history
 ├── Related files
 └── Known risks
 │
 ▼
CLAUDE CODE
 │
 │ Uses the retrieved context
 ▼
IMPLEMENTATION
 │
 ▼
BUDDY
 │
 ├── Records the development session
 ├── Tracks modified files
 ├── Records test outcomes
 ├── Updates project activity
 └── Helps capture reusable knowledge
You continue working in Claude Code. Buddy works around it.
1.3 The central philosophy
I want Buddy to follow five principles.
1. Remember what matters.
Not every conversation needs to be saved. Important decisions, project conventions, debugging lessons and technical constraints should become reusable knowledge.
2. Understand the project, not just individual files.
A project is a connected system. Changing one component can affect several others.
3. Make invisible development activity visible.
You should be able to understand what your agents have been doing without reconstructing everything manually from terminal output.
4. Show evidence, not just AI-generated opinions.
When Buddy says something is risky, it should explain why and point to the relevant files, dependencies, past incidents or missing tests.
5. Give developers control.
The developer should be able to inspect, modify, approve, archive and delete stored knowledge.
PART 2 — THE PRODUCT VISION
2.1 Product positioning
Product name: Buddy
Tagline: Your coding agent's memory, map and mission control.
Category: Coding-agent intelligence and developer observability platform.
The product should eventually work with several AI coding tools, but our initial focus will be:
Claude Code Accidentally Leaked Their Source Code and Sent Copyright Takedowns. Here's What Was Inside. | by Carson | Apr, 2026 | Medium
Claude Code
Primary integration
Session monitoring, context retrieval, memory and hooks.
OpenAI teams using Codex AI to generate full apps, raising questions about future of coding - Technology News | The Financial Express
OpenAI Codex
Primary integration
Project memory, session activity, context retrieval and hooks.
Future integrations could include Cursor, Windsurf, GitHub Copilot and other tools that offer suitable integration mechanisms.
We should not promise support for an agent until its APIs and local integration capabilities have been tested.
2.2 Who is Buddy for?
Initially, Buddy is designed for four kinds of users.
User
Problem Buddy solves
Solo developer
Forgets project decisions and previous solutions
AI-assisted coder
Has limited visibility into what coding agents are doing
Full-stack developer
Finds it difficult to understand complex dependencies
Developer maintaining multiple projects
Struggles to maintain context between projects

Later, Buddy could also serve:
Development teams.
Technical leads.
Software engineering managers.
Startups using multiple coding agents.
Organisations maintaining large codebases.
2.3 What makes Buddy different?
There are already plenty of AI coding assistants and code-review tools.
Buddy should differentiate itself by combining five capabilities in one product:
Persistent project memory.
Visual codebase intelligence.
Coding-agent activity monitoring.
Change-impact and risk analysis.
Intelligent context retrieval.
The important part is that these capabilities share the same project information.
For example, when Claude changes an authentication file, Buddy should be able to connect that change with:
The previous authentication implementation.
The architectural decision governing authentication.
Related services.
Previous bugs.
Relevant tests.
The current Git branch.
That interconnected understanding is the product's long-term advantage.
PART 3 — HOW A USER WILL ACTUALLY USE BUDDY
Before discussing technology, let's understand the experience from the developer's perspective.
3.1 First-time installation
A developer downloads and installs Buddy.
On opening it, they see a welcoming onboarding screen.
AgentKan - Visual KanBan for AI Coding Agents
agentkan.ai
The screen says:
Welcome to Buddy.
Your projects have history. Your coding agents should understand it.
The user gets three options:
Add an existing project.
Open a previously connected project.
Explore a sample project.
The user selects Add Project.
They select a local repository folder.
For example:
D:\Projects\my-application
Buddy requests permission to inspect that directory.
Once permission is granted, Buddy begins analysing the project.
3.2 Initial project analysis
Buddy examines:
Folder structure.
Source code files.
Programming languages.
Dependencies.
Package configuration.
README and documentation.
Git repository information.
Existing tests.
Important configuration files.
It then builds an initial representation of the project.
Imagine a project containing:
my-application/
│
├── frontend/
│   ├── components/
│   ├── pages/
│   └── hooks/
│
├── backend/
│   ├── routes/
│   ├── controllers/
│   ├── services/
│   └── middleware/
│
├── database/
│   └── schema/
│
├── tests/
│
├── package.json
└── README.md
Buddy identifies the important folders and their relationships.
It might determine:
Frontend
   |
   ▼
API Routes
   |
   ▼
Controllers
   |
   ▼
Services
   |
   ▼
Database
It also records the initial Git state.
The result is a starting project profile.
Expected result
When the developer opens Buddy for the first time, they should see a meaningful overview of their project rather than an empty dashboard.
3.3 Connecting Claude Code
On the Integrations page, the user selects Claude Code.
Buddy checks whether Claude Code is installed and whether the required configuration is available.
Then it offers:
Connect Claude Code
Buddy configures the necessary integration.
The user doesn't need to manually understand MCP configuration, hook scripts or JSON configuration files.
Buddy should:
Detect the relevant configuration location.
Back up any configuration file it needs to change.
Register its local MCP server.
Install supported lifecycle hooks.
Add optional project instructions only with user approval.
Verify the connection.
Display the connection status.
The developer can then open Claude Code and start coding.
3.4 A normal development session
Imagine this is the user's task:
Add a payment gateway to the existing application.
Claude begins investigating the repository.
Buddy receives supported activity events.
The developer can open Buddy and see something like:
Claude Code Agent Monitor - real-time dashboard for Claude Code
hoangsonww.github.io
LIVE SESSION

Agent: Claude Code
Project: My Application
Task: Payment gateway integration

Activity:

09:14 — Session started
09:15 — Examined payment routes
09:16 — Read PaymentService.ts
09:17 — Examined database schema
09:19 — Modified PaymentService.ts
09:21 — Modified payment.routes.ts
09:23 — Tests executed
09:24 — 2 tests failed
09:27 — Changes corrected
09:29 — Tests passed
09:30 — Session ended
Buddy is not trying to reproduce Claude's entire terminal interface.
It is providing a clean visual summary of what happened.
3.5 The next session
A few days later, the developer starts another session.
They ask:
Refactor the payment processing system.
Buddy can supply relevant information from previous sessions:
BUDDY MEMORY

Relevant information found:

1. Payment processing uses Stripe.
2. PaymentService handles transaction creation.
3. Idempotency keys are required.
4. Refund processing is handled separately.
5. Previous implementation encountered a duplicate
   transaction issue.

Relevant files:
- PaymentService.ts
- payment.routes.ts
- refund.service.ts

Relevant decision:
Do not combine payment capture and refund logic.
Claude can use that information before implementing anything.
This is the experience we are trying to create.
PART 4 — THE COMPLETE FEATURE SET
This is the most important part of the product specification.
We need to decide precisely what Buddy contains, what every feature does, and how the different features work together.
I propose dividing Buddy into eight main modules.
Buddy — Product modules
01. Overview
Main project dashboard and activity.
02. Memory
Long-term project knowledge.
03. Codebase
Architecture and dependency understanding.
04. Sessions
Agent activity and development history.
05. Changes
Change impact and risk analysis.
06. Context Engine
Relevant context for coding agents.
07. Integrations
Claude Code, Codex and connections.
08. Settings
Preferences, privacy and configuration.
4.1 Module 01 — Overview Dashboard
This is the home screen of Buddy.
It should give the developer an immediate understanding of the current state of the selected project.
The dashboard should answer five questions:
What is happening in my project?
Which coding agent is currently working?
What happened during recent sessions?
What important information should I know?
Are there any changes that deserve my attention?
Proposed dashboard layout
AI Coding Assistants for Engineering Teams: Adoption Checklist
aigenerator.tools
The dashboard will contain the following sections.
A. Project overview
Display:
Project name.
Repository location.
Current Git branch.
Main programming languages.
Number of indexed files.
Last indexed time.
Current repository status.
B. Development statistics
Example:
Metric
Example
Total recorded sessions
38
Sessions this week
9
Files touched in recorded sessions
124
Stored memories
27
Decisions recorded
12
Known issues recorded
4

These should be real counts from Buddy's database, not AI-generated estimates.
C. Active agent
Display the currently detected coding-agent activity.
For example:
Claude Code

● Connected
● Session active

Working on:
Implementing OAuth authentication

Last activity:
12 seconds ago

Files touched:
5
The interface should distinguish between an installed integration, a connected integration and an actively running session. These are three different states.
D. Recent activity
Display the last few development sessions and meaningful events.
E. Attention required
This section highlights information such as:
Changes to sensitive files.
A previous decision that conflicts with a proposed change.
A failed test run.
A dependency relationship that deserves examination.
An outdated memory record.
The dashboard should not create false alarms. Every warning should have a reason and an evidence link.
4.2 Module 02 — Buddy Memory
Core differentiating feature
This is arguably the heart of Buddy.
The objective is to make project knowledge persist beyond individual coding sessions.
A normal coding-agent conversation is temporary working context.
Buddy converts important information from development into structured, searchable, reusable knowledge.
What exactly should Buddy remember?
I propose six memory categories.
Memory category
What it stores
Example
Architecture
How the system is designed
Backend follows a service-controller structure
Decisions
Choices made during development
Use PostgreSQL rather than MongoDB
Conventions
Rules developers follow
All API errors use a common response format
Debugging lessons
Previous bugs and their solutions
JWT header normalization caused a 401 error
Known issues
Unresolved problems
Image uploads occasionally time out
Restrictions
Things agents must not change without approval
Do not replace the existing authentication system

How memory creation works
Suppose you tell Claude:
We are using PostgreSQL because we need relational constraints and transactions. Do not introduce MongoDB into this project.
Buddy should be able to store the important parts of that conversation.
The stored record could look like this:
{
  "type": "architectural_decision",
  "title": "Database technology",
  "content": "The project uses PostgreSQL. Do not introduce MongoDB without approval.",
  "reason": "Relational constraints and transaction requirements",
  "related_files": [
    "database/schema.ts"
  ],
  "source": {
    "agent": "claude-code",
    "session_id": "session_123"
  },
  "status": "active"
}
This is an illustrative data structure, not a final database schema.
The important thing is that Buddy stores the meaning of the decision, not just a transcript.
Memory should not be limited to automatic extraction
There should be three ways to save a memory.
1. Automatic memory suggestions
Buddy identifies potentially important information from supported session events or agent-supplied summaries.
The user reviews and approves the suggestion.
2. Agent-assisted memory
Claude or Codex explicitly calls Buddy's memory tool.
For example:
buddy_remember(
  category: "debugging_lesson",
  content: "..."
)
3. Manual memory creation
The developer can open the Memory section and add information directly.
This is important because developers sometimes know things that aren't present in a coding-agent conversation.
Memory management interface
Poirot — Investigating your Claude Code sessions
poirot.fyi
Every memory should display:
Title.
Category.
Short description.
Date created.
Last updated.
Source.
Related files.
Whether it is verified or needs review.
Whether it is active, archived or outdated.
Users should be able to:
Search memories.
Filter by category.
Edit a memory.
Pin important memories.
Archive irrelevant memories.
Delete memories permanently.
Open the original session or evidence when available.
An especially useful feature: Memory conflicts
Imagine you have a stored decision:
Do not change the current authentication architecture without approval.
Later, an agent proposes replacing the authentication module.
Buddy checks the proposed change against stored decisions and displays:
Potential architectural conflict
Review
The proposed authentication change may conflict with an existing project decision.
Existing decision: Preserve the current JWT architecture.
Source: Architecture Decision #17
Affected area: backend/middleware/auth.ts
This is a warning for developer review, not an automatic block.
This is one of the features that could make Buddy genuinely valuable.
4.3 Module 03 — Codebase Intelligence
The purpose of this module is to help developers understand how their project is structured.
Most coding agents can read code and search through files. Buddy should provide a persistent visual representation of the system.
A. Project structure
Buddy identifies:
Folders.
Source files.
Configuration files.
Entry points.
Modules.
Classes and functions where supported.
External dependencies.
The developer sees a navigable tree.
B. Architecture graph
This should be one of Buddy's visually strongest features.
IBM Bob Hackathon team: Repo-Archi-Graph Team
lablab.ai
For example:
            FRONTEND
                 │
                 ▼
             API ROUTER
                 │
           ┌─────┴─────┐
           ▼           ▼
       AUTH SERVICE  USER SERVICE
           │           │
           ▼           ▼
       JWT MODULE   USER MODEL
           │           │
           └─────┬─────┘
                 ▼
              DATABASE
When the user clicks a component, Buddy opens a side panel showing:
Description.
Files belonging to that component.
Incoming dependencies.
Outgoing dependencies.
Related tests.
Previous changes.
Relevant memories.
C. Dependency understanding
A dependency is simply a relationship between two parts of a software project.
For example:
PaymentService may depend on DatabaseService.
And PaymentController may depend on PaymentService.
If you modify DatabaseService, Buddy should identify the components that may be affected.
We should initially build this using code relationships that can be inspected from the repository.
We must be careful about the level of certainty:
Directly detected dependency.
Inferred relationship.
Manually recorded relationship.
Buddy must not present an inferred relationship as a confirmed one.
D. Codebase search
A developer should be able to search:
Where is user authentication handled?
Or:
Find all functions responsible for creating transactions.
Buddy should return matching code locations, not just a conversational answer.
Later, the search can become semantic, meaning that the user can search by purpose rather than needing exact names.
4.4 Module 04 — Agent Sessions and Activity
Core feature
This module makes coding-agent activity visible.
Every time a developer starts working with Claude Code or Codex, Buddy can record supported session information.
What is a session?
A session is one continuous coding-agent working period.
For example:
SESSION #42

Agent: Claude Code
Started: 09:14
Ended: 09:47

Task:
Implement OAuth authentication

Activity:
- Examined 8 files
- Modified 4 files
- Executed 6 commands
- Ran 3 test commands
- Encountered 2 reported errors

Final outcome:
Changes made; tests passed
where an exit result was observed.
The final outcome must be based on observed evidence, not an assumed agent success message.
Session timeline
cctrace: a local profiler for AI coding agents (Claude Code / Codex) - DEV Community
dev.to
The user should be able to open any session and inspect:
Time
Event
Details
09:14
Session started
Claude Code
09:15
File read
auth.ts
09:18
File modified
oauth.service.ts
09:23
Command executed
Test command
09:24
Test failed
Exit code 1
09:28
File modified
oauth.service.ts
09:30
Test passed
Exit code 0

What information should we capture?
Agent name.
Session ID, when available.
Start and end time.
Session status.
User task or summary, only when available and permitted.
Supported tool activity.
File paths accessed or modified, when available.
Commands by category.
Test outcomes, when observed.
Git changes.
Errors and recovery events.
Very important distinction
We should not claim that Buddy can see Claude's private internal reasoning.
It cannot reliably access hidden model reasoning, and we do not need it.
Instead, Buddy reconstructs an observable development history from supported events, file changes, Git history, test results and explicitly provided session summaries.
The user should be able to answer:
What did Claude change?
Which tests did it run?
Which files were touched?
What failed?
What was the final recorded state?
That is already highly useful.
4.5 Module 05 — Change Intelligence
This module answers one of the biggest questions in software development:
What could this code change affect?
Imagine Claude modifies:
backend/services/auth.service.ts
Buddy examines the codebase map and identifies potential affected components.
MODIFIED FILE

auth.service.ts
       │
       ▼
DEPENDENCIES
       │
       ├── auth.controller.ts
       ├── user.service.ts
       ├── session.middleware.ts
       └── protected.routes.ts
       │
       ▼
RELATED TESTS
       │
       ├── auth.test.ts
       └── session.test.ts
Change-impact analysis
The feature should show:
Files modified.
Direct dependencies.
Potential downstream dependencies.
Related tests.
Relevant historical decisions.
Previous bugs in the same area.
Whether important tests were observed running.
Risk indicator
We should also build an initial risk indicator.
Example:
Change risk assessment
High attention
78/100
Why Buddy raised this assessment
Authentication middleware is involved.
Six dependent components were identified.
The modified area has a previous recorded failure.
Related tests have not been observed running.
Illustrative score. This is a rule-based attention indicator, not a statistically calibrated 78% probability of failure.
How will this score work?
The first implementation should use transparent rules.
For example:
Factor
Why it matters
Sensitive file modified
Authentication or payment code deserves extra attention
Number of dependent components
More components may be affected
Size of the change
Large changes may require more verification
Test coverage
Missing relevant tests create uncertainty
Previous related failures
Similar changes have failed before
Database or API changes
Can affect other parts of the application

We will assign weights to these factors.
The resulting score is an indicator that helps prioritise review.
It is not a guarantee that a change will break something.
Later, we can replace or supplement these rules with an ML model trained on actual project history.
4.6 Module 06 — Context Engine
This module connects Buddy's intelligence to Claude Code and Codex.
It is responsible for retrieving the right information at the right time.
Think of it as a research assistant for the coding agent.
A coding agent shouldn't receive the entire history of a project every time it starts a task.
That would waste context, increase noise and potentially make the output worse.
Instead, Buddy should find only the information relevant to the current task.
Example
User request:
Refactor the user authentication system.
Buddy should identify:
RELEVANT PROJECT CONTEXT

1. Architecture
   Existing JWT authentication structure.

2. Important decisions
   Do not replace JWT without approval.

3. Related files
   auth.ts
   auth.service.ts
   session.middleware.ts

4. Historical bugs
   Header normalisation issue.

5. Relevant tests
   auth.test.ts
   session.test.ts
How does Buddy decide what to include?
Initially, it can use:
Search terms.
File relationships.
Previously stored memories.
Current Git changes.
Component relationships.
Metadata about the task.
Later, it can use vector search and smarter ranking.
Vector search simply means finding information based on meaning rather than exact matching words.
For example, a search for:
How do we handle login sessions?
Could find a memory titled:
JWT refresh-token lifecycle and session invalidation.
The wording is different, but the information is related.
Context packs
Every retrieval should ideally produce a small, organised package of information.
A context pack contains:
Relevant memories.
Relevant files.
Architecture information.
Previous decisions.
Known warnings.
Source references.
The user should also be able to inspect context packs from Buddy's UI.
This helps developers understand exactly what information an agent received from Buddy.
4.7 Module 07 — Integrations
This is where Buddy communicates with external coding agents.
The initial integrations will be Claude Code and Codex.
The Integrations screen should display:
MCP setup | DBConvert Streams Docs
streams.dbconvert.com
Integration
Status
Available functions
Claude Code
Connected / Disconnected
Memory, context, session events
Codex
Connected / Disconnected
Memory, context, session events

The actual functions available will depend on which adapter capabilities have been verified for that agent and installed version.
The integration wizard should support:
Automatic setup.
Manual setup.
Configuration preview.
Connection testing.
Enable/disable controls.
Configuration backup.
Repair/reconnect.
Uninstall.
Buddy should never silently overwrite existing agent configuration.
4.8 Module 08 — Settings
The Settings module will contain:
General settings: Theme, startup behaviour, notifications, default project.
Privacy settings: Data collection, event recording, raw session retention, indexing exclusions.
Memory settings: Automatic suggestions, approval requirements, memory retention.
Integration settings: Agent configurations, MCP server status, hooks.
Storage settings: Database location, storage usage, backup and restoration.
Developer settings: Logs, diagnostics, local API port and integration troubleshooting.
PART 5 — THE UI/UX: HOW BUDDY SHOULD LOOK AND FEEL
This is something I want us to take very seriously.
Buddy should not feel like a web dashboard that happens to show some developer statistics.
It should feel like a premium developer application.
The product should be visually satisfying enough that developers want to keep it open while working.
5.1 Design direction
My recommendation:
Dark-first, modern, minimal, high-information-density interface.
The design language should take inspiration from:
Linear's organisation and navigation.
Raycast's quick-access experience.
GitHub's developer-oriented information.
Vercel's clean technical dashboards.
Modern IDEs' code and file presentation.
These are design references, not products we are copying.
Suggested visual system
Element
Direction
Primary theme
Dark navy / charcoal
Secondary theme
Soft off-white
Accent
Electric violet or blue
Secondary accent
Teal
Warning
Amber
Error
Muted red
Typography
Inter or Geist
Corner radius
8–12 px
Icons
Lucide-style line icons
Animation
Subtle and functional

The interface should have clear visual hierarchy.
It should not have gradients, glowing boxes and animated effects everywhere.
The objective is sophistication, not decoration.
5.2 Main application layout
I recommend a persistent sidebar and a flexible content area.
SaaS Analytics Dashboard by Divyesh Sathiyamoorthi on Dribbble
dribbble.com
Proposed layout:
┌────────────────────────────────────────────────────────────┐
│ BUDDY       Project: My Application        Search   Profile │
├───────────────┬────────────────────────────────────────────┤
│               │                                            │
│ OVERVIEW      │                                            │
│               │                                            │
│ PROJECT       │             MAIN CONTENT                   │
│               │                                            │
│ Sessions      │                                            │
│ Memory        │                                            │
│ Codebase      │                                            │
│ Changes       │                                            │
│               │                                            │
│               │                                            │
│               │                                            │
│ INTEGRATIONS  │                                            │
│ Settings      │                                            │
│               │                                            │
│ ● Buddy       │                                            │
└───────────────┴────────────────────────────────────────────┘
Sidebar details
The sidebar should include:
Buddy logo and product name.
Project switcher.
Overview.
Sessions.
Memory.
Codebase.
Changes.
Integrations.
Settings.
Local service status.
Top navigation
The top bar should include:
Current project name.
Current Git branch.
Global search.
Notifications.
Agent connection status.
Profile or local user preferences.
5.3 Global search and command palette
This is a small feature that could make the overall UX much better.
Press:
Ctrl + K
The user gets a universal search box.
They can search:
A file.
A memory.
A previous session.
A decision.
A particular bug.
A component.
A project.
Example:
Search Buddy...

> authentication

  Memory
  Authentication architecture decision

  Files
  backend/auth.service.ts

  Sessions
  OAuth implementation — 24 Oct

  Known issues
  JWT token expiry bug
This should become one of the fastest ways to interact with Buddy.
5.4 Interaction design principles
A few rules are important:
No unnecessary clicks. Common actions should be easily accessible.
Show evidence. Every important finding should link to the underlying information.
Use progressive disclosure. Show a summary first, and provide details when the user opens an item.
Make statuses understandable. Use clear labels rather than technical error codes.
Keep the developer in control. Do not automatically execute, edit or install anything without appropriate approval.
Make empty states useful. A new project with no memories should suggest how to create its first memory rather than just displaying a blank screen.
5.5 Responsive behaviour
The first release should be designed primarily for desktop.
It should still adapt to smaller laptop windows and reasonable browser widths.
Mobile support can initially be limited to basic viewing rather than attempting to reproduce the complete development dashboard.
PART 6 — COMPLETE SYSTEM ARCHITECTURE
Now let's get into how Buddy will actually work internally.
I'll first explain the architecture in simple terms and then define the technology we should use.
6.1 The basic idea
Buddy will have five major internal parts:
Frontend — what the developer sees.
Backend — the main brain that handles information.
Local database — where project knowledge is stored.
Integration layer — how Claude Code and Codex communicate with Buddy.
Analysis engine — how Buddy analyses projects, memories and code changes.
Proposed architecture
Buddy — High-level architecture
FRONTEND — REACT APPLICATION
Dashboard · Memory · Sessions · Codebase · Changes
LOCAL BACKEND — BUDDY CORE
Project service · Memory service · Session service · API
SQLite
Local project information and history
Analysis Engine
Indexing, search and risk analysis
INTEGRATION LAYER
MCP server · Claude hooks · Codex hooks · CLI
Claude Code
Codex
Conceptual architecture, not a deployment diagram. All Buddy components initially run locally.
Let's understand each part.
6.2 Frontend — The visible application
This is the interface developers interact with.
It contains:
Dashboard.
Navigation.
Cards.
Graphs.
Timelines.
Search.
Tables.
Memory editor.
Settings.
Integration wizards.
The frontend should not independently read and modify arbitrary project files.
It sends requests to Buddy's backend.
For example:
Frontend:

"Show me the recent sessions."

          ↓

Backend:

Find sessions in the database.

          ↓

Frontend:

Display them in the Sessions page.
This separation keeps the interface organised and makes the product easier to extend.
6.3 Backend — The central brain
The backend coordinates everything Buddy does.
I propose dividing it into separate services.
Service
Responsibility
Project Service
Manages added repositories
Indexing Service
Examines source code and folder structure
Memory Service
Saves, searches and updates memories
Session Service
Records agent session events
Git Service
Reads commits, branches and changes
Dependency Service
Builds relationships between code components
Change Analysis Service
Identifies potential impact and risk
Context Service
Prepares information for agents
Integration Service
Manages connections with coding agents
Notification Service
Supplies warnings and activity updates

These do not need to be separate deployed applications.
For the first release, they can be modules inside one backend process.
That is simpler to develop and maintain.
6.4 Local database
Buddy needs to remember information across application restarts.
For the first release, I recommend SQLite.
SQLite is a lightweight database that stores structured information in a local file.
Instead of setting up a remote database server, Buddy can maintain its own database on the developer's machine.
Example:
Buddy/
│
├── data/
│   └── buddy.db
│
├── logs/
│
└── backups/
The actual location should follow the operating system's normal application-data conventions, rather than necessarily living inside the installation directory.
The database will contain:
Projects.
Files and symbols metadata.
Dependencies.
Memories.
Decisions.
Sessions.
Session events.
Change records.
Integration settings.
Indexing status.
SQLite is sufficient for the first stage.
We can consider a more advanced database when the product genuinely needs one.
6.5 Integration layer
This is the bridge between Buddy and the coding agents.
It will have two main mechanisms.
A. MCP — Model Context Protocol
Think of MCP as a standard communication interface through which an AI application can access another service's tools and information.
Buddy will expose a local MCP server.
Claude Code and Codex can connect to it.
For example, Buddy can expose tools such as:
buddy_search_memory()
buddy_get_project_overview()
buddy_get_architecture()
buddy_get_related_files()
buddy_check_change_impact()
buddy_remember()
The coding agent can then discover and call these functions.
An important design decision: MCP is the shared communication mechanism, while the actual integration setup remains agent-specific.
B. Hooks
A hook is an event-triggered script.
Imagine Claude modifies a file.
An appropriate event may notify Buddy that a file was modified.
Or imagine a coding session ends.
Buddy may receive a session-end event.
This helps Buddy maintain its development timeline without requiring the developer to manually log everything.
We will use supported hooks to collect information such as:
Session started.
Session ended.
Tool used.
File modified.
Command completed.
Test result observed.
Different agents may expose different event information, so we will build separate adapters that convert their events into a common Buddy format.
MCP provides the connection to Buddy's intelligence. Hooks provide activity notifications.
They solve different problems and should work together.
6.6 The complete communication flow
Consider the following example.
A developer says:
Claude, implement a new authentication module.
The sequence should look like this:
Developer gives a task to Claude
Claude begins its normal coding workflow.
Claude accesses Buddy through MCP
It requests the relevant project information.
Buddy Context Service searches
It retrieves relevant memories, architectural decisions and code relationships.
Buddy returns a context pack
Claude receives useful information with source references.
Claude implements the task
It reads and modifies files as usual.
Buddy receives supported activity events
Hooks record file changes, tool activity and session information.
Buddy analyses the resulting changes
It updates the project timeline and calculates a transparent change-risk indicator.
Developer opens Buddy
The dashboard shows activity, affected components, relevant history and warnings.
That's the overall operating principle.
PART 7 — THE EXACT TECH STACK WE SHOULD USE
Now let's choose the technologies.
I don't want to overcomplicate the first version by introducing technologies just because they sound impressive.
We should choose tools that are:
Reliable.
Well supported.
Suitable for local applications.
Easy to integrate.
Easy to extend.
Compatible with the AI coding tools we are targeting.
7.1 Recommended technology stack
Buddy — Technical stack
React Logo, Interactive, JavaScript, Web Development, Library PNG
Frontend: React + TypeScript + Vite
Application interface and interaction.
Tailwind CSS Wordmark Logo PNG Vector (SVG) Free Download in 2025 | Word mark logo, Css, Vector logo
UI: Tailwind CSS + shadcn/ui
Design system and reusable components.
Node.js Logo PNG, AI, EPS, CDR, PDF, SVG - iconLogoVector
Backend: Node.js + TypeScript + Fastify
Local server and application logic.
Logo SQLite – Logos PNG
Database: SQLite
Local persistence.
Model Context Protocol (MCP): The Open Standard for Connected AI | InsForge
Integration: MCP SDK
Communication between Buddy and agents.
Code Yellow Software
Version control: Git
Commit, branch and diff information.
Here is why each choice makes sense.
Frontend
React
Used to build the entire visual application.
TypeScript
A version of JavaScript that adds stronger type checking. It helps prevent common mistakes as the application becomes larger.
Vite
Runs and builds the frontend efficiently.
Tailwind CSS
Makes it easier to implement consistent styling.
shadcn/ui
Provides accessible and customisable interface components, such as dialogs, tables, menus and cards.
Additional libraries:
Library
Use
React Flow
Interactive architecture and dependency graphs
TanStack Query
Managing data received from the backend
Zustand
Small shared application states
Recharts
Charts and development statistics
Monaco Editor
Displaying code snippets and diffs
Lucide
Icons
Framer Motion
Subtle interface animations

We do not need to install everything on day one. Add libraries when their functionality is needed.
Backend
Node.js + TypeScript
This keeps our frontend and backend primarily in one programming language.
Fastify
A lightweight framework for creating the local API.
The API is simply the interface through which the frontend, CLI, integrations and other parts communicate with the backend.
Database
SQLite + Drizzle ORM
Drizzle makes it easier for our TypeScript code to work with database tables.
We will begin with SQLite full-text search for reliable keyword-based retrieval. We can add local embeddings and vector search later.
Code understanding
Tree-sitter
Tree-sitter helps Buddy understand the structure of source code.
For example, instead of seeing a file as thousands of lines of text, Buddy can identify:
Functions.
Classes.
Imports.
Methods.
Syntax structures.
We can use it to build better code relationships and more accurate indexing.
Git support
simple-git or the Git CLI
Used to obtain repository information.
Buddy should initially use read-only Git operations wherever possible.
Integration
MCP TypeScript SDK
Used to expose Buddy's tools to coding agents.
Separate adapters will handle Claude Code and Codex configuration and lifecycle events.
7.2 Why I recommend a local web application first
There are two ways to build the visible application.
A desktop application.
A browser-based application running locally.
My recommendation is to initially build Buddy as a local web application.
For example:
buddy start
This launches Buddy's local backend and opens the application in the browser:
http://127.0.0.1:47321
The application is still running on the user's computer. It does not need to be hosted publicly.
Why start this way?
Faster development.
Easier debugging.
Easier frontend development.
Simple local communication.
No need to immediately handle desktop packaging.
The same backend can later serve a desktop application.
Later, we can package the same React interface using Tauri to create an installable desktop application.
That will give Buddy a more native desktop experience without requiring us to rewrite its core.
PART 8 — HOW THE DATABASE WILL BE DESIGNED
We need a proper data structure from the beginning.
The following is the initial proposed model, not a requirement to create dozens of tables immediately.
The key concept is that every project has its own associated knowledge.
8.1 Main database entities
Entity
What it represents
Project
An added software repository
File
A file discovered in the repository
Symbol
A class, function or other code element
Dependency
A relationship between two code elements
Memory
A stored piece of project knowledge
Decision
A specific architectural or technical choice
Session
One coding-agent working session
Event
An activity recorded during a session
Change
A modification to a file or group of files
Integration
A connected coding agent
Context Pack
A collection of information returned to an agent

8.2 Relationship between the entities
PROJECT
   │
   ├── FILES
   │    ├── SYMBOLS
   │    └── DEPENDENCIES
   │
   ├── MEMORIES
   │    └── DECISIONS
   │
   ├── SESSIONS
   │    └── EVENTS
   │         └── CHANGES
   │
   └── INTEGRATIONS
For example, a memory belongs to a project.
A session also belongs to a project.
A session can generate multiple events.
An event can be related to a file.
This lets us connect historical development activity with the current structure of the repository.
8.3 Important data-storage decisions
Project separation: Information from one repository must never accidentally appear in another repository's context.
Source tracking: Every important memory should record where it came from.
Timestamps: Store when information was created and when it was last updated.
Version awareness: Files and memories should be associated with repository state where possible, so Buddy can detect outdated information.
Deletion: When a user deletes a memory, it should actually become unavailable for retrieval, not merely disappear from the UI.
Backup: Buddy should support exporting and restoring its database.
8.4 Example memory record
A more complete memory record could contain:
{
  "id": "mem_001",
  "project_id": "project_001",
  "category": "architectural_decision",
  "title": "Authentication architecture",
  "content": "Preserve the existing JWT system.",
  "reason": "Compatibility with existing services.",
  "related_files": [
    "backend/auth.ts",
    "backend/middleware/session.ts"
  ],
  "source_session": "session_042",
  "source_agent": "claude-code",
  "confidence": "high",
  "status": "active",
  "created_at": "2026-10-31T10:00:00",
  "updated_at": "2026-10-31T10:00:00"
}
This is the kind of information that makes later context retrieval possible.
PART 9 — HOW WE WILL ACTUALLY CONNECT CLAUDE CODE AND CODEX
This deserves a separate explanation because it is fundamental to Buddy.
9.1 Why MCP is important
Imagine Claude is working on your project.
It needs some information that exists inside Buddy.
How does it obtain that information?
We give it access to Buddy's MCP server.
The MCP server exposes a set of tools.
An AI coding agent can discover and call the available tools using the protocol.
For example:
Tool name:
buddy_search_memory

Input:
{
  "query": "authentication architecture"
}

Output:
{
  "results": [
    {
      "title": "JWT architecture decision",
      "content": "Preserve existing JWT system."
    }
  ]
}
The coding agent gets the result and can use it as additional context.
9.2 Initial Buddy MCP tools
I recommend starting with these tools.
Tool
Purpose
buddy_get_project_overview
Get basic project information
buddy_search_memory
Search historical knowledge
buddy_get_decisions
Retrieve important project decisions
buddy_search_code
Search code and relevant symbols
buddy_get_file_context
Understand a particular file
buddy_get_related_files
Find connected components
buddy_check_change_impact
Analyse potential effects of a change
buddy_remember
Save useful project knowledge
buddy_get_recent_activity
Retrieve recent recorded development activity

These tool names are proposed names. Their exact input and output formats will be finalised during implementation.
A critical rule
We should not expose 40 different MCP tools just because we can.
Too many tools can make it difficult for the coding agent to select the right one.
The initial set should remain small, clearly described and focused.
9.3 How hooks work
MCP is excellent for explicit requests from an agent.
Hooks help Buddy automatically notice relevant activity.
Consider a session-ending event.
The supported hook can notify Buddy.
Buddy then updates the recorded session status.
Similarly, when a coding agent modifies a file, Buddy can receive an event and update its activity information.
The exact events supported will differ between adapters.
9.4 One important engineering decision: never break the coding session
Buddy should be a supplementary system.
Suppose Buddy is closed, its database is temporarily unavailable, or its backend crashes.
Claude Code or Codex must still be able to function normally.
Therefore:
Session-logging hooks should have short timeouts.
Failed logging should not prevent file editing.
Events can be queued for retry when appropriate.
MCP errors should be reported clearly without corrupting agent configuration.
Buddy should not intercept destructive operations in its first release.
We will call this a fail-open integration design: Buddy's failure must not bring down the user's coding workflow.
9.5 Integration setup commands
The CLI could eventually support commands such as:
buddy init
Initialise Buddy.
buddy start
Start the local application.
buddy add .
Add the current repository.
buddy connect claude
Connect Claude Code.
buddy connect codex
Connect Codex.
buddy doctor
Check installation and diagnose integration problems.
buddy backup
Create a local backup.
The final command set will be refined as development progresses.
PART 10 — THE AI/ML COMPONENTS: WHERE THE INTELLIGENCE ACTUALLY COMES FROM
I want to spend some time here because Buddy should be an AI-powered product, but we shouldn't force machine learning into places where normal programming is more reliable.
There is a difference between:
A system that uses AI.
A system that uses machine learning.
A system that simply performs ordinary data processing.
Buddy will use all three where they make sense.
10.1 Component 1 — Semantic memory search
Suppose a developer searches:
Why did we change the way database connections are managed?
The exact phrase may not exist anywhere in Buddy's memory.
But there might be a saved memory saying:
We introduced connection pooling because opening new connections for each request caused resource exhaustion.
A normal keyword search might not find it.
Semantic search can find it because the two sentences have similar meanings.
How it works
MEMORY INFORMATION
       │
       ▼
TEXT PROCESSING
       │
       ▼
EMBEDDING MODEL
       │
       ▼
NUMERICAL REPRESENTATION
       │
       ▼
VECTOR STORAGE
       │
       ▼
SEARCH BY MEANING
An embedding model converts text into a numerical representation that captures some of its meaning.
Two related pieces of information can have similar representations even when they use different words.
What should we use?
For the first release:
SQLite FTS5 for keyword search.
Metadata and relationship-based ranking.
Then:
A local embedding model for semantic retrieval.
Vector storage using an appropriate SQLite extension or a separate local vector store.
This avoids making the first installation unnecessarily complicated.
10.2 Component 2 — Intelligent context selection
Buddy should determine which information is relevant to a coding task.
This is a ranking problem.
Example:
The task is:
Add a password-reset endpoint.
Buddy finds 50 potentially related pieces of information.
It should rank them:
Information
Relevance
Authentication architecture decision
Very high
Password-reset service file
Very high
Email notification service
High
Previous token-expiry bug
High
Frontend styling conventions
Low
Database backup configuration
Low

The top results are included in the context pack.
Initially, we can use a combination of rules, search relevance and dependency relationships.
Later, we could train or fine-tune a small ranking model using relevance feedback.
10.3 Component 3 — Change-risk prediction
Initially, this is a rule-based system.
Later, we can introduce supervised machine learning.
A supervised ML model learns from examples where the correct outcome is known.
In Buddy's case, examples could look like:
Historical change:

Files modified:
auth.ts
session.ts

Number of dependents:
8

Tests run:
2

Outcome:
Regression detected
Another example:
Historical change:

Files modified:
header.tsx

Number of dependents:
1

Tests run:
5

Outcome:
No regression observed
Over time, Buddy can collect a dataset of changes and their observed outcomes.
We could then train a model to predict whether a proposed change deserves additional scrutiny.
Potential models:
XGBoost.
Random Forest.
Gradient Boosted Trees.
Logistic Regression as a baseline.
We should compare these models rather than automatically choosing a complex one.
Where will the training data come from?
This is important.
We do not need to download a large random Kaggle dataset.
Buddy naturally creates a relevant dataset through development activity, provided the user enables collection and supplies appropriate outcome labels.
Potential data sources:
Git changes.
Test outcomes.
Failed builds.
Reverted commits.
Repeated failures.
Reported regressions.
Related files.
Change size.
Historical project incidents.
However, a failed test does not automatically mean a regression caused by the current change. Buddy will need to associate outcomes carefully, and users should be able to mark whether a reported issue was actually related.
This is why the first risk indicator must remain transparent and rule-based.
We should not claim that a model predicts a 90% chance of failure before we have enough reliable, labelled examples to justify that number.
10.4 Component 4 — Memory extraction
Buddy can identify potentially reusable information from development sessions.
For example, after a task the system may identify:
A new architecture decision.
A repeated debugging issue.
A project convention.
A new technical restriction.
A solution worth retaining.
The extraction can initially use structured agent-assisted summaries and simple rules.
An optional local or user-configured language model can be introduced later.
The important thing is that the resulting memory is reviewable and linked to its source.
10.5 What about training our own AI model?
We do not need to train a large foundation model.
That would waste time and computing resources.
We should use existing models where necessary and build the intelligence around our own problem.
The actual research opportunities are:
Better retrieval ranking for coding context.
Predicting change impact.
Detecting stale or contradictory project knowledge.
Learning which memories are useful for different types of coding tasks.
Identifying recurring failure patterns in agent-generated changes.
These are much more realistic and relevant directions.
PART 11 — DATA COLLECTION AND PRIVACY
This is a major product decision.
Developers work with private repositories, credentials, API keys, proprietary code and confidential information.
Buddy should be designed with privacy as a core feature, not as an afterthought.
11.1 Local-first architecture
The first version should run entirely on the developer's computer.
YOUR COMPUTER
│
├── Your code repository
│
├── Claude Code / Codex
│
└── Buddy
    ├── Frontend
    ├── Backend
    ├── Database
    ├── Memory
    └── Analysis
No cloud account should be required for the core product.
No external server should receive your source code by default.
11.2 What information does Buddy collect?
We should divide the data into three groups.
Data
Initial policy
Repository structure and file metadata
Local indexing after permission
Memory records and project decisions
Local storage
Session event metadata
Collected when supported and enabled
Raw prompts and transcripts
Off by default
Environment variables and credentials
Never intentionally collected
Raw terminal output
Not stored by default
Git diff metadata
Local, subject to configured exclusions

Important security rules
Rule 1: Respect .gitignore.
Ignored directories and files should normally be excluded from indexing.
There must also be explicit Buddy exclusions.
Rule 2: Ignore secrets.
Buddy should identify and exclude common secret files and patterns, such as .env, credentials and private keys.
Rule 3: Redact sensitive event details.
A hook may receive more information than Buddy needs.
We should use an allowlist of fields that are permitted to enter Buddy's database.
For example, record the command category and exit code, rather than saving an arbitrary command with its complete arguments.
Rule 4: Do not read outside the selected project without permission.
Rule 5: Give users control over retention and deletion.
Rule 6: No telemetry upload by default.
11.3 How Buddy protects the local application
Because our local API will be accessible through a browser, we must not assume that localhost is automatically safe from every security issue.
We should:
Bind the API to 127.0.0.1, not all network interfaces.
Use a random local authentication token for requests from hooks and integrations.
Validate input from every integration.
Restrict file access to registered project roots.
Prevent path traversal.
Validate browser-origin requests.
Avoid logging sensitive values.
Store application configuration with appropriate operating-system permissions.
SQLite does not automatically encrypt its database.
We should not falsely advertise the initial database as encrypted. We can protect it through filesystem permissions and consider optional encryption in a later release.
11.4 User privacy controls in the UI
The user should have direct access to:
What Buddy has indexed.
What information it has stored.
Which sessions it has recorded.
Which agent integrations are active.
Which folders are excluded.
How long raw event information is retained.
Backup and delete controls.
The user should never have to search through configuration files just to understand what Buddy knows about a project.
PART 12 — SOFTWARE REQUIREMENTS SPECIFICATION (SRS)
This section turns the product concept into requirements that a developer can implement and test.
It is divided into functional requirements, which describe what Buddy must do, and non-functional requirements, which describe how well and how safely it must do it.
12.1 Functional requirements
Priority definitions: P0 = essential for first usable release; P1 = important next addition; P2 = future enhancement.
ID
Requirement
Priority
FR-01
User can add a local project folder
P0
FR-02
Buddy can inspect and index supported repository files
P0
FR-03
User can view project information in a dashboard
P0
FR-04
Buddy can read Git branch, commits and changes
P0
FR-05
Buddy can store structured project memories
P0
FR-06
User can create, edit, search and delete memories
P0
FR-07
Buddy exposes memory tools through MCP
P0
FR-08
User can connect Claude Code
P0
FR-09
Buddy can record supported Claude session events
P0
FR-10
User can view historical sessions
P0
FR-11
Buddy can provide project context to an agent
P0
FR-12
Buddy can connect Codex through an independent adapter
P1
FR-13
Buddy can construct a code dependency graph
P1
FR-14
User can explore architecture visually
P1
FR-15
Buddy can identify files affected by a change
P1
FR-16
Buddy can display an explainable rule-based risk indicator
P1
FR-17
User can search across sessions, memories and files
P1
FR-18
Buddy can suggest memories for user approval
P1
FR-19
Buddy supports backup and restoration
P1
FR-20
Buddy provides intelligent retrieval with embeddings
P2
FR-21
Buddy learns project-specific failure patterns
P2
FR-22
Buddy supports team-level project knowledge
P2

The priorities are proposed release planning. We can adjust them after implementation discovery.
12.2 Non-functional requirements
These define the quality of the application.
Area
Requirement
Performance
Dashboard should feel responsive during normal local use
Startup
Target a local application startup within a few seconds on a typical development machine
Search
Common indexed searches should return quickly
Privacy
No cloud transmission of project code by default
Reliability
Buddy failures must not break the coding agent's core workflow
Scalability
Support multiple locally registered projects
Maintainability
Use separate modules for memory, sessions, indexing and integrations
Compatibility
Test supported operating systems and agent versions explicitly
Usability
Common tasks should be accessible without requiring CLI knowledge
Accessibility
Keyboard navigation, readable contrast and clear focus states
Data integrity
Database changes must be safe and recoverable
Observability
Provide diagnostic logs without leaking secrets

These are initial targets. Actual performance will be benchmarked with representative repositories.
12.3 User roles and permissions
The first release has a simple user model.
Local developer: The person who controls Buddy.
They can:
Add projects.
Connect agents.
Create and delete memories.
Inspect sessions.
Change settings.
Manage data.
There is no need for registration, login or a cloud user-management system in version one.
Team roles, shared access and permissions can be introduced later.
PART 13 — DETAILED USER WORKFLOWS
This section explains how individual operations should work from beginning to end.
13.1 Workflow A: Add a project
User opens Buddy
       ↓
Clicks "Add Project"
       ↓
Selects local folder
       ↓
Buddy requests access
       ↓
Checks for Git repository
       ↓
Reads supported files
       ↓
Scans project structure
       ↓
Builds initial index
       ↓
Saves project metadata
       ↓
Opens Project Dashboard
Expected result: The user can open Buddy and understand basic repository structure without manually configuring every folder.
13.2 Workflow B: Save a memory
Agent or user identifies
important information
       ↓
Memory suggestion created
       ↓
Buddy checks for duplicate
or conflicting records
       ↓
User reviews it
       ↓
User approves / edits / rejects
       ↓
Memory stored in database
       ↓
Memory becomes searchable
       ↓
Agent can retrieve it later
Expected result: Knowledge from previous development becomes reusable.
13.3 Workflow C: Coding-agent session
Developer starts Claude Code
       ↓
Buddy detects supported session event
       ↓
Session record created
       ↓
Agent can retrieve context through MCP
       ↓
Developer works normally
       ↓
Buddy receives supported activity events
       ↓
Files and changes are associated
       ↓
Session ends
       ↓
Summary and memory suggestions
are prepared where possible
       ↓
Session becomes available in dashboard
Expected result: The user gets a meaningful historical record of the coding session.
13.4 Workflow D: Change analysis
Agent modifies a file
       ↓
Buddy identifies the modification
       ↓
Reads current Git diff
       ↓
Examines dependency relationships
       ↓
Checks related memories
       ↓
Examines test information
       ↓
Calculates rule-based attention score
       ↓
Displays explanation in Changes page
Expected result: The user can understand the potential impact of a change and why Buddy considers it important.
13.5 Workflow E: Context retrieval
Agent receives a task
       ↓
Agent requests project context
       ↓
Buddy searches relevant memories
       ↓
Buddy searches code structure
       ↓
Buddy retrieves related decisions
       ↓
Information ranked
       ↓
Context pack created
       ↓
Agent receives concise result
Expected result: The agent receives relevant historical knowledge without needing the entire project history.
PART 14 — TECHNICAL DETAILS AND INTERNAL COMPONENT DESIGN
Now we'll get slightly deeper into implementation, without assuming that the reader needs to be an expert.
14.1 Recommended repository structure
We should use a monorepo.
A monorepo simply means keeping different parts of Buddy inside one main development repository.
It helps us maintain shared types, interfaces and utilities.
Proposed structure:
buddy/
│
├── apps/
│   │
│   ├── web/
│   │   └── React frontend
│   │
│   └── server/
│       └── Local backend
│
├── packages/
│   │
│   ├── database/
│   │   └── SQLite setup and schemas
│   │
│   ├── core/
│   │   └── Shared business logic
│   │
│   ├── indexing/
│   │   └── Repository indexing
│   │
│   ├── memory/
│   │   └── Memory management
│   │
│   ├── analysis/
│   │   └── Dependency and risk analysis
│   │
│   ├── mcp/
│   │   └── MCP server
│   │
│   ├── adapters/
│   │   ├── claude/
│   │   └── codex/
│   │
│   └── shared/
│       └── Shared types and validation
│
├── cli/
│   └── Buddy CLI
│
├── tests/
│
├── docs/
│
├── package.json
├── pnpm-workspace.yaml
└── README.md
We don't need to build every package at the beginning.
This is the intended structural direction.
14.2 Local backend endpoints
The frontend will communicate with the backend through an API.
For example:
Endpoint
Purpose
GET /api/projects
List projects
POST /api/projects
Add a project
GET /api/projects/:id
Get project details
GET /api/memories
Retrieve memories
POST /api/memories
Create a memory
PATCH /api/memories/:id
Update a memory
DELETE /api/memories/:id
Delete a memory
GET /api/sessions
Retrieve sessions
GET /api/sessions/:id
Retrieve session details
GET /api/codebase/graph
Retrieve dependency graph
GET /api/changes
Retrieve change analysis
GET /api/integrations
Get agent connection status
POST /api/integrations/connect
Configure an integration

These are proposed API routes. We can refine the naming and payload formats as we implement the services.
14.3 Real-time updates
The dashboard should update when relevant activity happens.
For example:
Claude modifies a file.
Buddy receives an event.
The backend records it.
The Sessions page updates.
The dashboard reflects the new activity.
We can initially use Server-Sent Events (SSE) or WebSockets for updates.
SSE is a simpler one-way stream from the backend to the frontend. Since most dashboard updates are delivered in one direction, it is a good starting choice.
14.4 Background indexing
We should not make the UI wait while Buddy analyses a large repository.
Repository indexing should run as a background task.
For example:
INDEXING

Scanning files            Complete
Reading package metadata  Complete
Parsing source files      In progress
Building relationships    Pending
Updating search index     Pending

Progress: 68%
The user can continue navigating Buddy while this takes place.
If indexing fails, Buddy should display the reason and offer a retry.
14.5 Incremental updates
We must avoid rescanning the entire repository every time one file changes.
Instead:
Detect changed files.
Identify which files are affected.
Re-parse the relevant files.
Update their relationships.
Update search information.
Refresh the dashboard.
This makes Buddy much more efficient.
PART 15 — ERROR HANDLING AND EDGE CASES
A good software requirements document should also describe what happens when things go wrong.
Here are the cases we should plan for.
Situation
Expected Buddy behaviour
Claude Code not installed
Offer manual setup instructions
Codex not installed
Show integration as unavailable
Backend stops unexpectedly
Agent workflow continues; Buddy shows disconnected status
MCP connection fails
Display a diagnostic error and reconnection option
Database unavailable
Preserve recoverable data and report the problem
Indexing fails
Mark affected files as not indexed and allow retry
Repository folder moved
Ask user to locate the new folder
File deleted from Git
Remove stale index entry after verification
Invalid memory data
Reject it with a clear validation message
Duplicate memory submitted
Suggest merging or updating
Conflicting memory detected
Show both records for user review
Agent version changes
Run compatibility checks before modifying configuration
Hook runs after Buddy stops
Ignore or queue safely without disrupting the agent
Huge repository
Apply indexing exclusions and incremental processing

15.1 Special case: multiple agents working on one project
Suppose Claude and Codex are both connected to the same repository.
Buddy must distinguish their sessions.
A session record should contain the agent's identity and a unique session reference when available.
The system must not assume that all file modifications belong to the most recently active agent.
We should use event metadata, timestamps, and agent-specific identifiers to associate activities correctly.
If attribution is uncertain, show it as unknown rather than inventing an agent identity.
15.2 Special case: memory becoming outdated
Suppose Buddy stores:
auth.ts handles all authentication logic.
Three months later, the application is redesigned.
That statement may no longer be true.
Buddy should be able to flag memories as potentially outdated when:
Their referenced files no longer exist.
The files have changed substantially.
A new decision conflicts with the stored information.
The user marks the memory as obsolete.
It should suggest verification instead of silently assuming the old memory remains correct.
PART 16 — THE FIRST VERSION: WHAT EXACTLY ARE WE GOING TO BUILD?
This is probably the most important planning decision.
We have a fairly large product vision. It would be a mistake to try to build all of it simultaneously.
I want us to establish a clear MVP.
MVP means Minimum Viable Product. In ordinary language, this is the smallest version of a product that is complete and useful enough for a real person to use.
It does not mean an ugly prototype with half-working buttons.
Our first version should already look and feel like a proper application.
16.1 Buddy v1.0 — Final proposed scope
First release
Feature
Included in first release?
Premium dashboard UI
Yes
Add and manage local projects
Yes
Basic repository indexing
Yes
Project overview
Yes
Memory creation and management
Yes
Keyword-based memory search
Yes
MCP server
Yes
Claude Code integration
Yes
Session event recording
Yes
Session history and timeline
Yes
Recent Git changes
Yes
Basic codebase structure view
Yes
Codex integration
Yes, through the next verified adapter release
Visual dependency graph
Basic version
Explainable change-risk indicator
Basic version
Semantic search with embeddings
Next enhancement
ML-based risk prediction
Future enhancement
Cloud synchronisation
No
Team collaboration
No
Multi-agent orchestration
No
Automatic code modification
No

I recommend implementing the Codex adapter immediately after the Claude adapter, rather than waiting until much later. The underlying product architecture should support both from the beginning.
What makes this version useful?
Let's imagine you install Buddy today.
You should be able to:
Add your project.
See a visually appealing overview.
Let Buddy understand its basic code structure.
Save important development knowledge.
Connect Claude Code.
Ask Claude to retrieve stored knowledge.
See recorded coding sessions.
Examine changes and recent activity.
Search previous memories.
Understand basic dependencies and potential change risks.
That is already a real developer productivity application.
PART 17 — DEVELOPMENT ROADMAP: FROM ZERO TO A WORKING PRODUCT
Let's divide the development into practical stages.
The estimates below are rough planning estimates for a focused solo development effort, not guaranteed delivery times. A polished interface and reliable integration testing will take longer than simply making a demonstration work once.
Buddy development roadmap
Phase 0 — Product foundation
Planning
Finalise requirements, repository structure, database model, UI design system and architecture.
Phase 1 — Visual application
Frontend
Build the complete navigation, project dashboard, memory screen, sessions screen, integrations and settings.
Establish the visual identity and reusable components.
Phase 2 — Buddy Core
Backend
Implement the local server, SQLite database, project management, repository indexing, Git reading and core APIs.
Phase 3 — Memory Engine
Intelligence
Implement memory creation, editing, deletion, deduplication, search, source references and context-pack generation.
Phase 4 — Claude Code integration
Agent integration
Implement MCP tools, supported hooks, automatic setup, session logging and diagnostics.
Phase 5 — Codex integration
Second adapter
Add the Codex adapter, configuration support, lifecycle-event recording and integration testing.
Phase 6 — Codebase and change intelligence
Analysis
Add dependency mapping, architecture graph, recent changes and the transparent risk indicator.
Phase 7 — Quality and release
Release preparation
Test installation, privacy, error recovery, backups, performance and cross-platform behaviour.
An indicative effort breakdown
Stage
Estimated focused effort
Foundation and design
1–2 days
Frontend and core UI
3–5 days
Backend and database
3–5 days
Indexing and memory
3–4 days
Claude integration
2–4 days
Codex integration
2–4 days
Codebase graph and risk
3–5 days
Testing and release preparation
3–4 days

Some stages can overlap, and the estimates will depend on how much code we generate with Claude Code.
A realistic initial planning envelope is approximately 3–5 focused weeks for a polished and properly integrated first release.
We can get a smaller working prototype earlier, but I would rather build a dependable foundation than rush into a collection of incomplete features.
17.1 What should we develop first, in practical terms?
Here is the precise order I would use.
First: Establish the application shell.
Build the sidebar, top navigation, project switcher, dashboard, theme system and design components.
Second: Establish data persistence.
Make sure Buddy can create projects and save information to SQLite.
Third: Build the Memory module.
The memory feature is the core reason for building Buddy, so it should become functional early.
Fourth: Build the local MCP server.
Expose the memory and project-context functions to Claude.
Fifth: Implement hooks.
Capture supported session events and populate the Sessions interface.
Sixth: Add Codex.
Reuse the core services and implement a separate adapter.
Seventh: Complete codebase intelligence and change analysis.
Eighth: Test everything with actual development repositories.
PART 18 — TESTING AND QUALITY ASSURANCE
We should not consider Buddy complete just because the UI looks good and the demo works.
It needs proper testing.
18.1 Testing categories
Type
What we test
Unit testing
Individual services and functions
Integration testing
Communication between modules
Database testing
Saving, updating and deleting information
MCP testing
Agent tool requests and responses
Hook testing
Session events and file events
UI testing
Navigation, interactions and error states
Security testing
Access restrictions and sensitive data
Performance testing
Indexing and search speed
Recovery testing
Backend shutdown and database restoration

Recommended tools
Vitest for unit tests.
Playwright for browser-based end-to-end testing.
Testing Library for frontend interactions.
Fixture-based tests for Claude and Codex event formats.
We should also create sample repositories that contain realistic code structures, dependencies, tests and Git histories.
18.2 Acceptance criteria
These are conditions that must be met before we can call the initial release usable.
Requirement
How we verify it
Project onboarding
A new local repository can be added successfully
Indexing
Supported files and project metadata are indexed
Memory
User can create, edit, search and delete memories
Agent integration
Claude can access Buddy's MCP tools
Codex integration
Codex can access Buddy's supported tools through its adapter
Event tracking
Supported session events appear with correct timestamps
Context retrieval
The agent receives relevant stored project information
Privacy
Core operations work without uploading project data
Reliability
Closing Buddy does not stop the coding agent from functioning
UI/UX
Navigation, forms, search and empty/error states work properly
Backup
Local data can be exported and restored

A particularly important test
We need to conduct this experiment:
Add a new project to Buddy.
Save an architectural decision.
Close Claude Code completely.
Restart the computer or restart Buddy.
Open a fresh Claude Code session.
Ask a question related to the stored decision.
Have Claude retrieve the information through Buddy.
Confirm that the correct historical decision is returned.
This proves that Buddy provides actual persistent memory, rather than simply passing context around within one session.
PART 19 — A COMPLETE PRODUCT DEMONSTRATION
Now imagine demonstrating Buddy to a developer, potential employer, technical interviewer or someone evaluating the project.
I want the demonstration to tell a coherent story.
The demo scenario
We have an existing full-stack application.
It uses:
React frontend.
Node.js backend.
PostgreSQL.
JWT-based authentication.
Several API services.
Buddy has indexed the repository and Claude Code is connected.
Scene 1 — Open the application
The dashboard appears.
The user sees:
Project information.
Current branch.
Recent development sessions.
Stored memories.
Agent connection status.
Recent code changes.
Scene 2 — Open the architecture graph
The user navigates to Codebase.
Buddy displays:
React Frontend
       │
       ▼
API Layer
       │
       ▼
Authentication
       │
       ▼
User Service
       │
       ▼
PostgreSQL
The user clicks Authentication and sees associated files, dependencies and previous changes.
Scene 3 — Ask Claude to make a change
The user requests:
Implement Google OAuth authentication.
Claude begins working.
Buddy supplies the relevant context:
Existing JWT architecture.
Authentication-related memories.
Previous implementation issues.
Relevant files.
Scene 4 — Watch the session
The user opens Buddy's Sessions section.
The activity timeline updates.
Files are shown as Claude inspects and modifies them.
Scene 5 — Examine the change
Buddy identifies that several authentication-related files have been modified.
The Changes section displays:
Files touched.
Dependencies affected.
Related tests.
Existing architectural decisions.
Risk factors.
Scene 6 — Save a new decision
During development, the team decides that all OAuth providers must use a common interface.
This is saved as a new memory.
Scene 7 — Start a fresh session
A few days later, the user asks Claude to add another OAuth provider.
Buddy retrieves the previous decision.
Claude can continue development with the correct historical information.
The final product experience
One project. One persistent memory. Multiple coding agents.
Buddy becomes the knowledge layer that stays with your project regardless of which coding agent you use or how many sessions you start.
PART 20 — WHAT WE CAN ADD AFTER THE FIRST RELEASE
The first release establishes the foundation. Once Buddy has been used in real projects, we can expand it.
I would divide future development into four directions.
20.1 Buddy Intelligence
This is where we introduce more advanced AI and ML.
Potential features:
Semantic memory retrieval.
Intelligent context ranking.
Stale-memory detection.
Contradiction detection.
Personalised context selection.
Learned change-risk prediction.
Automatic identification of repeated failure patterns.
20.2 Buddy Observatory
Make development activity even more visual.
Possible additions:
Agent performance analytics.
Task completion history.
Test failure patterns.
Change frequency.
Development timelines.
Agent comparison.
Project health trends.
We must distinguish observable performance metrics from claims about model intelligence. For example, successful test runs can be measured, but a meaningful productivity comparison needs a carefully defined evaluation method.
20.3 Buddy Team
This would be a major expansion.
Imagine several developers working on the same codebase.
One developer makes a technical decision.
Another developer starts working with Codex.
Buddy makes the relevant decision available to that developer's coding agent.
Potential additions:
Shared memory.
Team decisions.
Shared architecture documentation.
Developer ownership.
Team activity.
Access permissions.
Shared project intelligence.
This could turn Buddy into an actual engineering knowledge platform.
20.4 Buddy Ecosystem
Longer-term possibilities:
GitHub integration.
Pull request change-impact reports.
CI/CD integration.
IDE extensions.
VS Code support.
Additional coding-agent integrations.
Optional cloud backup.
Plugin ecosystem.
Desktop application packaging.
Team administration.
None of these should delay the first product.
PART 21 — RISKS, LIMITATIONS AND DECISIONS WE MUST GET RIGHT
A proper product plan must acknowledge where things can go wrong.
Risk
Why it matters
Our approach
Coding-agent integration changes
Agent configuration and events evolve
Separate adapters, version checks and compatibility tests
Incorrect memories
Bad historical context can mislead an agent
Evidence, user approval and editable records
Too much context
Can waste the agent's available context
Small ranked context packs
Incomplete code analysis
Static analysis cannot understand every runtime relationship
Label detected and inferred dependencies
False risk warnings
A rule-based score is not an actual failure probability
Show the reason for every score
Large repositories
Initial indexing may become slow
Incremental indexing and exclusions
Privacy concerns
Source code can be sensitive
Local-first architecture and strict data controls
UI complexity
Too many metrics can overwhelm developers
Progressive disclosure and user-controlled detail
Integration failure
Buddy must not interrupt coding
Fail-open event capture and diagnostics

Three particularly important product decisions
Decision 1 — Buddy must not become an uncontrolled autonomous agent.
Its job is to provide context, analyse information and make recommendations. The user remains in control of code changes.
Decision 2 — Buddy's memory must have sources.
A memory with no indication of where it came from is difficult to trust.
Decision 3 — The UI is part of the product, not an optional finishing touch.
We should design and test the frontend alongside the backend from the beginning.
PART 22 — HOW WE WILL MEASURE WHETHER BUDDY IS SUCCESSFUL
We should decide what success looks like.
I suggest using these measurements.
Metric
What it tells us
Memory retrieval relevance
Whether the agent retrieves useful historical information
Context usefulness
Whether retrieved context actually helps with tasks
Memory duplication rate
Whether the system stores too many repeated records
Memory freshness
Whether stored information remains accurate
Session capture completeness
Whether supported events are recorded correctly
Change-impact usefulness
Whether identified dependencies are relevant
Risk-warning usefulness
Whether users find the warnings actionable
Application responsiveness
Whether Buddy feels fast
Integration reliability
Whether the agent can consistently access Buddy
User interaction time
How quickly developers can find information

Some especially useful experiments would be:
Experiment A: Give Claude the same coding task with and without Buddy's stored historical context. Compare correctness, adherence to project decisions and time spent resolving previously known issues.
Experiment B: Evaluate memory search on a collection of manually labelled questions and relevant memories.
Experiment C: Evaluate change-impact detection against known dependency relationships and actual affected tests.
Experiment D: Compare the initial rule-based risk indicator with actual observed regression outcomes as the dataset grows.
This gives Buddy a credible research and evaluation component in addition to being a useful product.
PART 23 — EXACTLY HOW BUDDY WILL RUN ON A DEVELOPER'S COMPUTER
I want to make the deployment model particularly clear because this determines how the entire application will be organised.
23.1 Buddy's local operating model
When a user starts Buddy, we will run three main things.
1. Buddy Core
The central local process. It manages the database, project information, memory, indexing and APIs.
2. Buddy Interface
The frontend that displays the dashboard and receives user interactions.
3. Buddy Agent Connectors
The MCP server processes and hook scripts through which the coding agents interact with Buddy.
Conceptually:
                    COMPUTER
                         │
             ┌───────────┴────────────┐
             │                        │
             ▼                        ▼
       BUDDY CORE               BUDDY UI
       Node.js                 React + Vite
             │                        │
             │                   Local API
             │                        │
             └────────────┬───────────┘
                          │
                     buddy.db
                          │
             ┌────────────┴─────────────┐
             │                          │
             ▼                          ▼
        CLAUDE ADAPTER             CODEX ADAPTER
             │                          │
             ▼                          ▼
         Claude Code                   Codex
The actual agent adapters can run as separate local processes. They communicate with Buddy Core through the local API.
Why separate these processes?
Because each part has a different responsibility.
If the frontend closes, the backend can continue recording supported events.
If an MCP connection restarts, the Buddy database remains safe.
If an agent is disconnected, the user can still open their project dashboard.
If Buddy is stopped, Claude and Codex should still work normally.
This is a much more dependable architecture than putting everything into one large application process.
23.2 Installation experience
Eventually, the developer should simply download Buddy, install it, and launch it.
For early development, we can use:
pnpm install
pnpm dev
For running the built application:
buddy start
Buddy should:
Start the local backend.
Initialise the database if necessary.
Check whether indexing jobs are running.
Start the frontend.
Open the dashboard in the browser.
Display application health and integration status.
When the user closes the application, Buddy should shut down gracefully.
We can introduce background startup and a native desktop wrapper later.
23.3 What happens when the user connects an agent?
For Claude Code, Buddy will configure its MCP connection and supported hooks.
For Codex, Buddy will configure its MCP connection and supported hooks separately.
Each adapter needs its own configuration generator.
A key engineering detail: we should first read the existing configuration, modify only the necessary entries, preserve everything else, and keep a backup.
We must also make the setup reversible.
The user should be able to disconnect Buddy without breaking their existing agent configuration.
23.4 Will the agent automatically use Buddy?
This requires an important clarification.
Registering an MCP server makes tools available to the agent. It does not guarantee that the model will call those tools on every relevant task.
To improve reliability, Buddy's installation wizard should offer to add a small, clearly explained project instruction or agent skill.
For example:
When working on this project:

1. Consult Buddy when you need historical
   architecture decisions or debugging knowledge.

2. Retrieve relevant project context before
   making changes to sensitive components.

3. Save important new decisions through Buddy
   when they are explicitly established.

4. Do not treat an old memory as more authoritative
   than current verified code or user instructions.
The user must approve the addition.
We should not silently rewrite CLAUDE.md, AGENTS.md or other configuration files.
This approach combines automatic availability with an explicit instruction to use Buddy when relevant.
PART 24 — WHAT DATA WILL WE NEED TO BUILD BUDDY?
One of the original requirements was that the project should not depend on finding an enormous, difficult-to-obtain training dataset.
The good news is that Buddy's core data comes from the developer's own repository and development activity.
24.1 Data sources
Data source
Information obtained
Local repository
Files, folders and source code
Git
Changes, commits, branches and history
Coding-agent integrations
Supported activity and session events
Existing project documentation
Architecture and conventions
Developer input
Decisions, restrictions and memory corrections
Test execution
Observed test results
Stored memories
Historical project knowledge

No external training dataset is required for the basic product.
24.2 What data do we need for future ML?
For change-risk prediction, Buddy will need examples of:
Changes that caused regressions.
Changes that passed verification.
Files that frequently participate in failures.
Test results.
Reverts.
Developer-confirmed incidents.
For retrieval improvement, it can learn from:
Search queries.
Which memories developers open.
Which retrieved records are useful.
Which records developers reject as irrelevant.
Such feedback should be collected locally and with user consent.
This is particularly useful because we can eventually build models around real coding-agent workflows rather than training something unrelated to our actual application.
PART 25 — GLOSSARY: TECHNICAL TERMS EXPLAINED SIMPLY
This section is important because the product uses quite a few technical terms. Anyone reading the specification should understand them.
Term
Meaning in simple language
AI agent
An AI system that can perform multi-step tasks using tools
Claude Code
Anthropic's coding agent that works with a developer's repository
Codex
OpenAI's coding agent
MCP
A standard way for an AI application to communicate with external tools and services
Hook
A script or action triggered by a particular event
API
A defined way for two pieces of software to communicate
Backend
The part of an application that handles logic and data
Frontend
The visual part the user interacts with
Database
A place where information is stored in an organised way
SQLite
A lightweight database stored in a local file
Indexing
Examining a repository and building a searchable representation of it
Dependency
A relationship where one part of a program relies on another
Code graph
A visual representation of how parts of a codebase are connected
Git
A tool for tracking changes in source code
Commit
A recorded snapshot of code changes
Session
One coding-agent working period
Context
Information available to an AI agent while performing a task
Context pack
A selected bundle of information supplied to an agent
Embedding
A numerical representation of text or other data that captures useful meaning
Vector search
Searching for information based on similarity of meaning
Semantic search
Finding information by meaning rather than exact words
Model training
Teaching a machine-learning model from examples
Supervised learning
Learning from examples with known outcomes
Risk indicator
A score that highlights areas deserving additional attention
Monorepo
One main repository containing multiple application packages
Local-first
A product that processes and stores its primary information on the user's own device
Incremental indexing
Updating only the parts of a project that have changed
Adapter
A separate integration component that connects Buddy to a particular coding agent
SSE
A technology that sends live updates from a server to a browser
CLI
A command-line interface that accepts commands such as buddy start

PART 26 — FINAL PRODUCT DEFINITION
Let's bring the complete idea together.
BUDDY
Your coding agent's memory, map and mission control.
Claudette — The open-source desktop companion for Claude Code | Claudette
utensils.io
What it is
A local-first AI-powered developer intelligence platform that works alongside coding agents, provides persistent project memory, understands codebase relationships, records development activity and helps developers evaluate changes.
What problem it solves
Coding agents can perform complex development tasks, but developers still need a reliable way to preserve project knowledge, access historical context, understand agent activity and evaluate the potential impact of code changes.
What makes it valuable
A shared intelligence layer that remains available across coding sessions and different coding agents, presented through a visual interface designed specifically for developers.
Initial technologies
React · TypeScript · Vite · Tailwind · Node.js · Fastify · SQLite · Drizzle · Tree-sitter · Git · MCP
Initial integrations
Claude Code and OpenAI Codex.
Initial operating model
Local application, local database, local indexing and local agent communication.
Long-term direction
An intelligent engineering knowledge and observability platform for the entire agentic software-development lifecycle.
My final recommendation
There are three things I particularly want us to get right while building Buddy.
1. The visual experience must be excellent.
I don't want us to spend three weeks building backend functionality and then put together a dashboard in the last two days.
The interface should be planned from the beginning. It is one of Buddy's principal product features.
2. Memory must work reliably before advanced ML.
A perfectly designed architecture graph is impressive, but the ability to remember a technical decision from last month and correctly provide it to Claude today is the core value of this product.
That should be our first major technical milestone.
3. Build a genuine tool, not just a portfolio demonstration.
Every feature we implement should have an actual use case. You should be able to install Buddy on your own laptop, add your real projects, connect Claude Code, and use the application during everyday development.
That is the standard I would use to judge whether this project has succeeded.
Current integration feasibility
The proposed architecture is based on existing extension mechanisms, not hypothetical integrations.
Anthropic's official Claude Code extension documentation describes MCP, lifecycle hooks, skills and plugins. Hooks can execute scripts, HTTP requests and MCP calls in response to supported events.
 Claude Code Docs
OpenAI's current Codex MCP documentation covers connecting MCP servers, and its hooks documentation describes lifecycle-event integrations and configuration.
 ChatGPT Learn+1
The MCP specification provides the common protocol foundation for exposing tools and resources to AI applications.
 GitHub+1
We will still validate individual features against the installed versions of Claude Code and Codex before implementing each adapter.
My recommendation: Treat this entire specification as Buddy's Version 1.0 product blueprint. Don't start by asking Claude to code the entire application in one prompt. First establish the repository architecture, UI design system, database structure and integration contracts. Then implement each module in a controlled sequence.
The next logical deliverable should be Buddy's actual screen-by-screen UI/UX blueprint and development task breakdown, so that the product can be built systematically using Claude Code without losing sight of this specification.

Your coding agent's memory, map and mission control.
Understand Anything Deep Dive: Codebase Knowledge Graphs That Teach Developers and AI Agents
agentpedia.codes
Product Requirements Document + Software Requirements Specification + System Design Blueprint
Document version: 1.0
Product type: AI-powered developer productivity and coding-agent intelligence platform
Primary integrations: Claude Code and OpenAI Codex
Initial deployment: Local application running on the developer's computer
Intended audience: Individual developers initially, with teams and engineering organisations as future users.
I am going to treat this as the foundational specification for the product, not just a brainstorm or a list of features.
One important decision: Buddy is not going to be another AI coding assistant. It will work alongside coding assistants and make them more useful by providing the things they currently don't give developers in one coherent, visual experience: long-term project memory, codebase understanding, historical context, development activity visibility and change-risk intelligence.
The goal is that a developer can keep Claude Code or Codex open in their terminal, work as usual, and have Buddy running alongside them as a visually rich control centre.
I have also made one deliberate scope decision: we will build a strong, useful foundation first. We will not pretend that every advanced AI feature needs to exist in version one. Some things will be deterministic initially and become ML-powered as Buddy collects enough meaningful data.
PART 1 — UNDERSTANDING THE PRODUCT FROM ZERO
1.1 What exactly is Buddy?
Imagine you are developing a fairly large application using Claude Code.
You have been working on it for three months.
During that time:
You have made hundreds of code changes.
You have solved dozens of bugs.
You have made architectural decisions.
You have experimented with different libraries.
You have rejected certain approaches.
You have changed database schemas.
You have worked with multiple branches.
You have started and stopped many Claude sessions.
You have probably forgotten why some parts of the application were implemented in a particular way.
Now imagine opening a fresh Claude Code session.
You say:
Add Google OAuth authentication to my application.
Claude begins examining your repository and proposes an implementation.
But it doesn't know that three weeks ago you explicitly decided to keep your existing JWT-based authentication architecture because of a compatibility requirement.
It doesn't know that an earlier attempt at a similar change broke your middleware.
It doesn't necessarily know that four other services depend on the authentication module.
It may understand the code currently in front of it, but it lacks access to all the important historical context that makes your project unique.
This is the problem Buddy solves.
Buddy acts as an external intelligence layer that continuously builds an understanding of your project.
It remembers important information, understands relationships between components, tracks development sessions and provides relevant context whenever you or your coding agent need it.
Think of it this way:
Without Buddy
With Buddy
Agent starts with limited historical context
Agent can retrieve relevant project history
Important decisions get forgotten
Decisions are stored and searchable
You manually investigate dependencies
Buddy visualises the relationships
Past debugging lessons disappear into chat history
Debugging knowledge becomes reusable
Difficult to understand what an agent changed
Visual development timeline
Impact of a proposed change is unclear
Change impact and risk explanations
Knowledge is spread across files and sessions
One central project knowledge centre

Buddy is essentially a long-term memory and intelligence system for your software projects.
1.2 What Buddy is NOT
It is equally important to understand what we are not building.
Buddy is not:
A replacement for Claude Code.
A replacement for Codex.
Another conversational chatbot.
A basic code editor.
A GitHub alternative.
A generic code-review application.
A tool that automatically changes code without your permission.
A service that needs to receive your entire repository on a remote server.
Your existing coding agent remains responsible for understanding instructions, generating code and executing development tasks.
Buddy provides supporting intelligence.
For example:
YOU
 │
 │ "Implement OAuth login"
 ▼
CLAUDE CODE
 │
 │ Before implementation:
 │
 │ "Buddy, what should I know
 │  about this authentication system?"
 │
 ▼
BUDDY
 │
 ├── Existing architecture
 ├── Previous decisions
 ├── Relevant debugging history
 ├── Related files
 └── Known risks
 │
 ▼
CLAUDE CODE
 │
 │ Uses the retrieved context
 ▼
IMPLEMENTATION
 │
 ▼
BUDDY
 │
 ├── Records the development session
 ├── Tracks modified files
 ├── Records test outcomes
 ├── Updates project activity
 └── Helps capture reusable knowledge
You continue working in Claude Code. Buddy works around it.
1.3 The central philosophy
I want Buddy to follow five principles.
1. Remember what matters.
Not every conversation needs to be saved. Important decisions, project conventions, debugging lessons and technical constraints should become reusable knowledge.
2. Understand the project, not just individual files.
A project is a connected system. Changing one component can affect several others.
3. Make invisible development activity visible.
You should be able to understand what your agents have been doing without reconstructing everything manually from terminal output.
4. Show evidence, not just AI-generated opinions.
When Buddy says something is risky, it should explain why and point to the relevant files, dependencies, past incidents or missing tests.
5. Give developers control.
The developer should be able to inspect, modify, approve, archive and delete stored knowledge.
PART 2 — THE PRODUCT VISION
2.1 Product positioning
Product name: Buddy
Tagline: Your coding agent's memory, map and mission control.
Category: Coding-agent intelligence and developer observability platform.
The product should eventually work with several AI coding tools, but our initial focus will be:
Claude Code Accidentally Leaked Their Source Code and Sent Copyright Takedowns. Here's What Was Inside. | by Carson | Apr, 2026 | Medium
Claude Code
Primary integration
Session monitoring, context retrieval, memory and hooks.
OpenAI teams using Codex AI to generate full apps, raising questions about future of coding - Technology News | The Financial Express
OpenAI Codex
Primary integration
Project memory, session activity, context retrieval and hooks.
Future integrations could include Cursor, Windsurf, GitHub Copilot and other tools that offer suitable integration mechanisms.
We should not promise support for an agent until its APIs and local integration capabilities have been tested.
2.2 Who is Buddy for?
Initially, Buddy is designed for four kinds of users.
User
Problem Buddy solves
Solo developer
Forgets project decisions and previous solutions
AI-assisted coder
Has limited visibility into what coding agents are doing
Full-stack developer
Finds it difficult to understand complex dependencies
Developer maintaining multiple projects
Struggles to maintain context between projects

Later, Buddy could also serve:
Development teams.
Technical leads.
Software engineering managers.
Startups using multiple coding agents.
Organisations maintaining large codebases.
2.3 What makes Buddy different?
There are already plenty of AI coding assistants and code-review tools.
Buddy should differentiate itself by combining five capabilities in one product:
Persistent project memory.
Visual codebase intelligence.
Coding-agent activity monitoring.
Change-impact and risk analysis.
Intelligent context retrieval.
The important part is that these capabilities share the same project information.
For example, when Claude changes an authentication file, Buddy should be able to connect that change with:
The previous authentication implementation.
The architectural decision governing authentication.
Related services.
Previous bugs.
Relevant tests.
The current Git branch.
That interconnected understanding is the product's long-term advantage.
PART 3 — HOW A USER WILL ACTUALLY USE BUDDY
Before discussing technology, let's understand the experience from the developer's perspective.
3.1 First-time installation
A developer downloads and installs Buddy.
On opening it, they see a welcoming onboarding screen.
AgentKan - Visual KanBan for AI Coding Agents
agentkan.ai
The screen says:
Welcome to Buddy.
Your projects have history. Your coding agents should understand it.
The user gets three options:
Add an existing project.
Open a previously connected project.
Explore a sample project.
The user selects Add Project.
They select a local repository folder.
For example:
D:\Projects\my-application
Buddy requests permission to inspect that directory.
Once permission is granted, Buddy begins analysing the project.
3.2 Initial project analysis
Buddy examines:
Folder structure.
Source code files.
Programming languages.
Dependencies.
Package configuration.
README and documentation.
Git repository information.
Existing tests.
Important configuration files.
It then builds an initial representation of the project.
Imagine a project containing:
my-application/
│
├── frontend/
│   ├── components/
│   ├── pages/
│   └── hooks/
│
├── backend/
│   ├── routes/
│   ├── controllers/
│   ├── services/
│   └── middleware/
│
├── database/
│   └── schema/
│
├── tests/
│
├── package.json
└── README.md
Buddy identifies the important folders and their relationships.
It might determine:
Frontend
   |
   ▼
API Routes
   |
   ▼
Controllers
   |
   ▼
Services
   |
   ▼
Database
It also records the initial Git state.
The result is a starting project profile.
Expected result
When the developer opens Buddy for the first time, they should see a meaningful overview of their project rather than an empty dashboard.
3.3 Connecting Claude Code
On the Integrations page, the user selects Claude Code.
Buddy checks whether Claude Code is installed and whether the required configuration is available.
Then it offers:
Connect Claude Code
Buddy configures the necessary integration.
The user doesn't need to manually understand MCP configuration, hook scripts or JSON configuration files.
Buddy should:
Detect the relevant configuration location.
Back up any configuration file it needs to change.
Register its local MCP server.
Install supported lifecycle hooks.
Add optional project instructions only with user approval.
Verify the connection.
Display the connection status.
The developer can then open Claude Code and start coding.
3.4 A normal development session
Imagine this is the user's task:
Add a payment gateway to the existing application.
Claude begins investigating the repository.
Buddy receives supported activity events.
The developer can open Buddy and see something like:
Claude Code Agent Monitor - real-time dashboard for Claude Code
hoangsonww.github.io
LIVE SESSION

Agent: Claude Code
Project: My Application
Task: Payment gateway integration

Activity:

09:14 — Session started
09:15 — Examined payment routes
09:16 — Read PaymentService.ts
09:17 — Examined database schema
09:19 — Modified PaymentService.ts
09:21 — Modified payment.routes.ts
09:23 — Tests executed
09:24 — 2 tests failed
09:27 — Changes corrected
09:29 — Tests passed
09:30 — Session ended
Buddy is not trying to reproduce Claude's entire terminal interface.
It is providing a clean visual summary of what happened.
3.5 The next session
A few days later, the developer starts another session.
They ask:
Refactor the payment processing system.
Buddy can supply relevant information from previous sessions:
BUDDY MEMORY

Relevant information found:

1. Payment processing uses Stripe.
2. PaymentService handles transaction creation.
3. Idempotency keys are required.
4. Refund processing is handled separately.
5. Previous implementation encountered a duplicate
   transaction issue.

Relevant files:
- PaymentService.ts
- payment.routes.ts
- refund.service.ts

Relevant decision:
Do not combine payment capture and refund logic.
Claude can use that information before implementing anything.
This is the experience we are trying to create.
PART 4 — THE COMPLETE FEATURE SET
This is the most important part of the product specification.
We need to decide precisely what Buddy contains, what every feature does, and how the different features work together.
I propose dividing Buddy into eight main modules.
Buddy — Product modules
01. Overview
Main project dashboard and activity.
02. Memory
Long-term project knowledge.
03. Codebase
Architecture and dependency understanding.
04. Sessions
Agent activity and development history.
05. Changes
Change impact and risk analysis.
06. Context Engine
Relevant context for coding agents.
07. Integrations
Claude Code, Codex and connections.
08. Settings
Preferences, privacy and configuration.
4.1 Module 01 — Overview Dashboard
This is the home screen of Buddy.
It should give the developer an immediate understanding of the current state of the selected project.
The dashboard should answer five questions:
What is happening in my project?
Which coding agent is currently working?
What happened during recent sessions?
What important information should I know?
Are there any changes that deserve my attention?
Proposed dashboard layout
AI Coding Assistants for Engineering Teams: Adoption Checklist
aigenerator.tools
The dashboard will contain the following sections.
A. Project overview
Display:
Project name.
Repository location.
Current Git branch.
Main programming languages.
Number of indexed files.
Last indexed time.
Current repository status.
B. Development statistics
Example:
Metric
Example
Total recorded sessions
38
Sessions this week
9
Files touched in recorded sessions
124
Stored memories
27
Decisions recorded
12
Known issues recorded
4

These should be real counts from Buddy's database, not AI-generated estimates.
C. Active agent
Display the currently detected coding-agent activity.
For example:
Claude Code

● Connected
● Session active

Working on:
Implementing OAuth authentication

Last activity:
12 seconds ago

Files touched:
5
The interface should distinguish between an installed integration, a connected integration and an actively running session. These are three different states.
D. Recent activity
Display the last few development sessions and meaningful events.
E. Attention required
This section highlights information such as:
Changes to sensitive files.
A previous decision that conflicts with a proposed change.
A failed test run.
A dependency relationship that deserves examination.
An outdated memory record.
The dashboard should not create false alarms. Every warning should have a reason and an evidence link.
4.2 Module 02 — Buddy Memory
Core differentiating feature
This is arguably the heart of Buddy.
The objective is to make project knowledge persist beyond individual coding sessions.
A normal coding-agent conversation is temporary working context.
Buddy converts important information from development into structured, searchable, reusable knowledge.
What exactly should Buddy remember?
I propose six memory categories.
Memory category
What it stores
Example
Architecture
How the system is designed
Backend follows a service-controller structure
Decisions
Choices made during development
Use PostgreSQL rather than MongoDB
Conventions
Rules developers follow
All API errors use a common response format
Debugging lessons
Previous bugs and their solutions
JWT header normalization caused a 401 error
Known issues
Unresolved problems
Image uploads occasionally time out
Restrictions
Things agents must not change without approval
Do not replace the existing authentication system

How memory creation works
Suppose you tell Claude:
We are using PostgreSQL because we need relational constraints and transactions. Do not introduce MongoDB into this project.
Buddy should be able to store the important parts of that conversation.
The stored record could look like this:
{
  "type": "architectural_decision",
  "title": "Database technology",
  "content": "The project uses PostgreSQL. Do not introduce MongoDB without approval.",
  "reason": "Relational constraints and transaction requirements",
  "related_files": [
    "database/schema.ts"
  ],
  "source": {
    "agent": "claude-code",
    "session_id": "session_123"
  },
  "status": "active"
}
This is an illustrative data structure, not a final database schema.
The important thing is that Buddy stores the meaning of the decision, not just a transcript.
Memory should not be limited to automatic extraction
There should be three ways to save a memory.
1. Automatic memory suggestions
Buddy identifies potentially important information from supported session events or agent-supplied summaries.
The user reviews and approves the suggestion.
2. Agent-assisted memory
Claude or Codex explicitly calls Buddy's memory tool.
For example:
buddy_remember(
  category: "debugging_lesson",
  content: "..."
)
3. Manual memory creation
The developer can open the Memory section and add information directly.
This is important because developers sometimes know things that aren't present in a coding-agent conversation.
Memory management interface
Poirot — Investigating your Claude Code sessions
poirot.fyi
Every memory should display:
Title.
Category.
Short description.
Date created.
Last updated.
Source.
Related files.
Whether it is verified or needs review.
Whether it is active, archived or outdated.
Users should be able to:
Search memories.
Filter by category.
Edit a memory.
Pin important memories.
Archive irrelevant memories.
Delete memories permanently.
Open the original session or evidence when available.
An especially useful feature: Memory conflicts
Imagine you have a stored decision:
Do not change the current authentication architecture without approval.
Later, an agent proposes replacing the authentication module.
Buddy checks the proposed change against stored decisions and displays:
Potential architectural conflict
Review
The proposed authentication change may conflict with an existing project decision.
Existing decision: Preserve the current JWT architecture.
Source: Architecture Decision #17
Affected area: backend/middleware/auth.ts
This is a warning for developer review, not an automatic block.
This is one of the features that could make Buddy genuinely valuable.
4.3 Module 03 — Codebase Intelligence
The purpose of this module is to help developers understand how their project is structured.
Most coding agents can read code and search through files. Buddy should provide a persistent visual representation of the system.
A. Project structure
Buddy identifies:
Folders.
Source files.
Configuration files.
Entry points.
Modules.
Classes and functions where supported.
External dependencies.
The developer sees a navigable tree.
B. Architecture graph
This should be one of Buddy's visually strongest features.
IBM Bob Hackathon team: Repo-Archi-Graph Team
lablab.ai
For example:
            FRONTEND
                 │
                 ▼
             API ROUTER
                 │
           ┌─────┴─────┐
           ▼           ▼
       AUTH SERVICE  USER SERVICE
           │           │
           ▼           ▼
       JWT MODULE   USER MODEL
           │           │
           └─────┬─────┘
                 ▼
              DATABASE
When the user clicks a component, Buddy opens a side panel showing:
Description.
Files belonging to that component.
Incoming dependencies.
Outgoing dependencies.
Related tests.
Previous changes.
Relevant memories.
C. Dependency understanding
A dependency is simply a relationship between two parts of a software project.
For example:
PaymentService may depend on DatabaseService.
And PaymentController may depend on PaymentService.
If you modify DatabaseService, Buddy should identify the components that may be affected.
We should initially build this using code relationships that can be inspected from the repository.
We must be careful about the level of certainty:
Directly detected dependency.
Inferred relationship.
Manually recorded relationship.
Buddy must not present an inferred relationship as a confirmed one.
D. Codebase search
A developer should be able to search:
Where is user authentication handled?
Or:
Find all functions responsible for creating transactions.
Buddy should return matching code locations, not just a conversational answer.
Later, the search can become semantic, meaning that the user can search by purpose rather than needing exact names.
4.4 Module 04 — Agent Sessions and Activity
Core feature
This module makes coding-agent activity visible.
Every time a developer starts working with Claude Code or Codex, Buddy can record supported session information.
What is a session?
A session is one continuous coding-agent working period.
For example:
SESSION #42

Agent: Claude Code
Started: 09:14
Ended: 09:47

Task:
Implement OAuth authentication

Activity:
- Examined 8 files
- Modified 4 files
- Executed 6 commands
- Ran 3 test commands
- Encountered 2 reported errors

Final outcome:
Changes made; tests passed
where an exit result was observed.
The final outcome must be based on observed evidence, not an assumed agent success message.
Session timeline
cctrace: a local profiler for AI coding agents (Claude Code / Codex) - DEV Community
dev.to
The user should be able to open any session and inspect:
Time
Event
Details
09:14
Session started
Claude Code
09:15
File read
auth.ts
09:18
File modified
oauth.service.ts
09:23
Command executed
Test command
09:24
Test failed
Exit code 1
09:28
File modified
oauth.service.ts
09:30
Test passed
Exit code 0

What information should we capture?
Agent name.
Session ID, when available.
Start and end time.
Session status.
User task or summary, only when available and permitted.
Supported tool activity.
File paths accessed or modified, when available.
Commands by category.
Test outcomes, when observed.
Git changes.
Errors and recovery events.
Very important distinction
We should not claim that Buddy can see Claude's private internal reasoning.
It cannot reliably access hidden model reasoning, and we do not need it.
Instead, Buddy reconstructs an observable development history from supported events, file changes, Git history, test results and explicitly provided session summaries.
The user should be able to answer:
What did Claude change?
Which tests did it run?
Which files were touched?
What failed?
What was the final recorded state?
That is already highly useful.
4.5 Module 05 — Change Intelligence
This module answers one of the biggest questions in software development:
What could this code change affect?
Imagine Claude modifies:
backend/services/auth.service.ts
Buddy examines the codebase map and identifies potential affected components.
MODIFIED FILE

auth.service.ts
       │
       ▼
DEPENDENCIES
       │
       ├── auth.controller.ts
       ├── user.service.ts
       ├── session.middleware.ts
       └── protected.routes.ts
       │
       ▼
RELATED TESTS
       │
       ├── auth.test.ts
       └── session.test.ts
Change-impact analysis
The feature should show:
Files modified.
Direct dependencies.
Potential downstream dependencies.
Related tests.
Relevant historical decisions.
Previous bugs in the same area.
Whether important tests were observed running.
Risk indicator
We should also build an initial risk indicator.
Example:
Change risk assessment
High attention
78/100
Why Buddy raised this assessment
Authentication middleware is involved.
Six dependent components were identified.
The modified area has a previous recorded failure.
Related tests have not been observed running.
Illustrative score. This is a rule-based attention indicator, not a statistically calibrated 78% probability of failure.
How will this score work?
The first implementation should use transparent rules.
For example:
Factor
Why it matters
Sensitive file modified
Authentication or payment code deserves extra attention
Number of dependent components
More components may be affected
Size of the change
Large changes may require more verification
Test coverage
Missing relevant tests create uncertainty
Previous related failures
Similar changes have failed before
Database or API changes
Can affect other parts of the application

We will assign weights to these factors.
The resulting score is an indicator that helps prioritise review.
It is not a guarantee that a change will break something.
Later, we can replace or supplement these rules with an ML model trained on actual project history.
4.6 Module 06 — Context Engine
This module connects Buddy's intelligence to Claude Code and Codex.
It is responsible for retrieving the right information at the right time.
Think of it as a research assistant for the coding agent.
A coding agent shouldn't receive the entire history of a project every time it starts a task.
That would waste context, increase noise and potentially make the output worse.
Instead, Buddy should find only the information relevant to the current task.
Example
User request:
Refactor the user authentication system.
Buddy should identify:
RELEVANT PROJECT CONTEXT

1. Architecture
   Existing JWT authentication structure.

2. Important decisions
   Do not replace JWT without approval.

3. Related files
   auth.ts
   auth.service.ts
   session.middleware.ts

4. Historical bugs
   Header normalisation issue.

5. Relevant tests
   auth.test.ts
   session.test.ts
How does Buddy decide what to include?
Initially, it can use:
Search terms.
File relationships.
Previously stored memories.
Current Git changes.
Component relationships.
Metadata about the task.
Later, it can use vector search and smarter ranking.
Vector search simply means finding information based on meaning rather than exact matching words.
For example, a search for:
How do we handle login sessions?
Could find a memory titled:
JWT refresh-token lifecycle and session invalidation.
The wording is different, but the information is related.
Context packs
Every retrieval should ideally produce a small, organised package of information.
A context pack contains:
Relevant memories.
Relevant files.
Architecture information.
Previous decisions.
Known warnings.
Source references.
The user should also be able to inspect context packs from Buddy's UI.
This helps developers understand exactly what information an agent received from Buddy.
4.7 Module 07 — Integrations
This is where Buddy communicates with external coding agents.
The initial integrations will be Claude Code and Codex.
The Integrations screen should display:
MCP setup | DBConvert Streams Docs
streams.dbconvert.com
Integration
Status
Available functions
Claude Code
Connected / Disconnected
Memory, context, session events
Codex
Connected / Disconnected
Memory, context, session events

The actual functions available will depend on which adapter capabilities have been verified for that agent and installed version.
The integration wizard should support:
Automatic setup.
Manual setup.
Configuration preview.
Connection testing.
Enable/disable controls.
Configuration backup.
Repair/reconnect.
Uninstall.
Buddy should never silently overwrite existing agent configuration.
4.8 Module 08 — Settings
The Settings module will contain:
General settings: Theme, startup behaviour, notifications, default project.
Privacy settings: Data collection, event recording, raw session retention, indexing exclusions.
Memory settings: Automatic suggestions, approval requirements, memory retention.
Integration settings: Agent configurations, MCP server status, hooks.
Storage settings: Database location, storage usage, backup and restoration.
Developer settings: Logs, diagnostics, local API port and integration troubleshooting.
PART 5 — THE UI/UX: HOW BUDDY SHOULD LOOK AND FEEL
This is something I want us to take very seriously.
Buddy should not feel like a web dashboard that happens to show some developer statistics.
It should feel like a premium developer application.
The product should be visually satisfying enough that developers want to keep it open while working.
5.1 Design direction
My recommendation:
Dark-first, modern, minimal, high-information-density interface.
The design language should take inspiration from:
Linear's organisation and navigation.
Raycast's quick-access experience.
GitHub's developer-oriented information.
Vercel's clean technical dashboards.
Modern IDEs' code and file presentation.
These are design references, not products we are copying.
Suggested visual system
Element
Direction
Primary theme
Dark navy / charcoal
Secondary theme
Soft off-white
Accent
Electric violet or blue
Secondary accent
Teal
Warning
Amber
Error
Muted red
Typography
Inter or Geist
Corner radius
8–12 px
Icons
Lucide-style line icons
Animation
Subtle and functional

The interface should have clear visual hierarchy.
It should not have gradients, glowing boxes and animated effects everywhere.
The objective is sophistication, not decoration.
5.2 Main application layout
I recommend a persistent sidebar and a flexible content area.
SaaS Analytics Dashboard by Divyesh Sathiyamoorthi on Dribbble
dribbble.com
Proposed layout:
┌────────────────────────────────────────────────────────────┐
│ BUDDY       Project: My Application        Search   Profile │
├───────────────┬────────────────────────────────────────────┤
│               │                                            │
│ OVERVIEW      │                                            │
│               │                                            │
│ PROJECT       │             MAIN CONTENT                   │
│               │                                            │
│ Sessions      │                                            │
│ Memory        │                                            │
│ Codebase      │                                            │
│ Changes       │                                            │
│               │                                            │
│               │                                            │
│               │                                            │
│ INTEGRATIONS  │                                            │
│ Settings      │                                            │
│               │                                            │
│ ● Buddy       │                                            │
└───────────────┴────────────────────────────────────────────┘
Sidebar details
The sidebar should include:
Buddy logo and product name.
Project switcher.
Overview.
Sessions.
Memory.
Codebase.
Changes.
Integrations.
Settings.
Local service status.
Top navigation
The top bar should include:
Current project name.
Current Git branch.
Global search.
Notifications.
Agent connection status.
Profile or local user preferences.
5.3 Global search and command palette
This is a small feature that could make the overall UX much better.
Press:
Ctrl + K
The user gets a universal search box.
They can search:
A file.
A memory.
A previous session.
A decision.
A particular bug.
A component.
A project.
Example:
Search Buddy...

> authentication

  Memory
  Authentication architecture decision

  Files
  backend/auth.service.ts

  Sessions
  OAuth implementation — 24 Oct

  Known issues
  JWT token expiry bug
This should become one of the fastest ways to interact with Buddy.
5.4 Interaction design principles
A few rules are important:
No unnecessary clicks. Common actions should be easily accessible.
Show evidence. Every important finding should link to the underlying information.
Use progressive disclosure. Show a summary first, and provide details when the user opens an item.
Make statuses understandable. Use clear labels rather than technical error codes.
Keep the developer in control. Do not automatically execute, edit or install anything without appropriate approval.
Make empty states useful. A new project with no memories should suggest how to create its first memory rather than just displaying a blank screen.
5.5 Responsive behaviour
The first release should be designed primarily for desktop.
It should still adapt to smaller laptop windows and reasonable browser widths.
Mobile support can initially be limited to basic viewing rather than attempting to reproduce the complete development dashboard.
PART 6 — COMPLETE SYSTEM ARCHITECTURE
Now let's get into how Buddy will actually work internally.
I'll first explain the architecture in simple terms and then define the technology we should use.
6.1 The basic idea
Buddy will have five major internal parts:
Frontend — what the developer sees.
Backend — the main brain that handles information.
Local database — where project knowledge is stored.
Integration layer — how Claude Code and Codex communicate with Buddy.
Analysis engine — how Buddy analyses projects, memories and code changes.
Proposed architecture
Buddy — High-level architecture
FRONTEND — REACT APPLICATION
Dashboard · Memory · Sessions · Codebase · Changes
LOCAL BACKEND — BUDDY CORE
Project service · Memory service · Session service · API
SQLite
Local project information and history
Analysis Engine
Indexing, search and risk analysis
INTEGRATION LAYER
MCP server · Claude hooks · Codex hooks · CLI
Claude Code
Codex
Conceptual architecture, not a deployment diagram. All Buddy components initially run locally.
Let's understand each part.
6.2 Frontend — The visible application
This is the interface developers interact with.
It contains:
Dashboard.
Navigation.
Cards.
Graphs.
Timelines.
Search.
Tables.
Memory editor.
Settings.
Integration wizards.
The frontend should not independently read and modify arbitrary project files.
It sends requests to Buddy's backend.
For example:
Frontend:

"Show me the recent sessions."

          ↓

Backend:

Find sessions in the database.

          ↓

Frontend:

Display them in the Sessions page.
This separation keeps the interface organised and makes the product easier to extend.
6.3 Backend — The central brain
The backend coordinates everything Buddy does.
I propose dividing it into separate services.
Service
Responsibility
Project Service
Manages added repositories
Indexing Service
Examines source code and folder structure
Memory Service
Saves, searches and updates memories
Session Service
Records agent session events
Git Service
Reads commits, branches and changes
Dependency Service
Builds relationships between code components
Change Analysis Service
Identifies potential impact and risk
Context Service
Prepares information for agents
Integration Service
Manages connections with coding agents
Notification Service
Supplies warnings and activity updates

These do not need to be separate deployed applications.
For the first release, they can be modules inside one backend process.
That is simpler to develop and maintain.
6.4 Local database
Buddy needs to remember information across application restarts.
For the first release, I recommend SQLite.
SQLite is a lightweight database that stores structured information in a local file.
Instead of setting up a remote database server, Buddy can maintain its own database on the developer's machine.
Example:
Buddy/
│
├── data/
│   └── buddy.db
│
├── logs/
│
└── backups/
The actual location should follow the operating system's normal application-data conventions, rather than necessarily living inside the installation directory.
The database will contain:
Projects.
Files and symbols metadata.
Dependencies.
Memories.
Decisions.
Sessions.
Session events.
Change records.
Integration settings.
Indexing status.
SQLite is sufficient for the first stage.
We can consider a more advanced database when the product genuinely needs one.
6.5 Integration layer
This is the bridge between Buddy and the coding agents.
It will have two main mechanisms.
A. MCP — Model Context Protocol
Think of MCP as a standard communication interface through which an AI application can access another service's tools and information.
Buddy will expose a local MCP server.
Claude Code and Codex can connect to it.
For example, Buddy can expose tools such as:
buddy_search_memory()
buddy_get_project_overview()
buddy_get_architecture()
buddy_get_related_files()
buddy_check_change_impact()
buddy_remember()
The coding agent can then discover and call these functions.
An important design decision: MCP is the shared communication mechanism, while the actual integration setup remains agent-specific.
B. Hooks
A hook is an event-triggered script.
Imagine Claude modifies a file.
An appropriate event may notify Buddy that a file was modified.
Or imagine a coding session ends.
Buddy may receive a session-end event.
This helps Buddy maintain its development timeline without requiring the developer to manually log everything.
We will use supported hooks to collect information such as:
Session started.
Session ended.
Tool used.
File modified.
Command completed.
Test result observed.
Different agents may expose different event information, so we will build separate adapters that convert their events into a common Buddy format.
MCP provides the connection to Buddy's intelligence. Hooks provide activity notifications.
They solve different problems and should work together.
6.6 The complete communication flow
Consider the following example.
A developer says:
Claude, implement a new authentication module.
The sequence should look like this:
Developer gives a task to Claude
Claude begins its normal coding workflow.
Claude accesses Buddy through MCP
It requests the relevant project information.
Buddy Context Service searches
It retrieves relevant memories, architectural decisions and code relationships.
Buddy returns a context pack
Claude receives useful information with source references.
Claude implements the task
It reads and modifies files as usual.
Buddy receives supported activity events
Hooks record file changes, tool activity and session information.
Buddy analyses the resulting changes
It updates the project timeline and calculates a transparent change-risk indicator.
Developer opens Buddy
The dashboard shows activity, affected components, relevant history and warnings.
That's the overall operating principle.
PART 7 — THE EXACT TECH STACK WE SHOULD USE
Now let's choose the technologies.
I don't want to overcomplicate the first version by introducing technologies just because they sound impressive.
We should choose tools that are:
Reliable.
Well supported.
Suitable for local applications.
Easy to integrate.
Easy to extend.
Compatible with the AI coding tools we are targeting.
7.1 Recommended technology stack
Buddy — Technical stack
React Logo, Interactive, JavaScript, Web Development, Library PNG
Frontend: React + TypeScript + Vite
Application interface and interaction.
Tailwind CSS Wordmark Logo PNG Vector (SVG) Free Download in 2025 | Word mark logo, Css, Vector logo
UI: Tailwind CSS + shadcn/ui
Design system and reusable components.
Node.js Logo PNG, AI, EPS, CDR, PDF, SVG - iconLogoVector
Backend: Node.js + TypeScript + Fastify
Local server and application logic.
Logo SQLite – Logos PNG
Database: SQLite
Local persistence.
Model Context Protocol (MCP): The Open Standard for Connected AI | InsForge
Integration: MCP SDK
Communication between Buddy and agents.
Code Yellow Software
Version control: Git
Commit, branch and diff information.
Here is why each choice makes sense.
Frontend
React
Used to build the entire visual application.
TypeScript
A version of JavaScript that adds stronger type checking. It helps prevent common mistakes as the application becomes larger.
Vite
Runs and builds the frontend efficiently.
Tailwind CSS
Makes it easier to implement consistent styling.
shadcn/ui
Provides accessible and customisable interface components, such as dialogs, tables, menus and cards.
Additional libraries:
Library
Use
React Flow
Interactive architecture and dependency graphs
TanStack Query
Managing data received from the backend
Zustand
Small shared application states
Recharts
Charts and development statistics
Monaco Editor
Displaying code snippets and diffs
Lucide
Icons
Framer Motion
Subtle interface animations

We do not need to install everything on day one. Add libraries when their functionality is needed.
Backend
Node.js + TypeScript
This keeps our frontend and backend primarily in one programming language.
Fastify
A lightweight framework for creating the local API.
The API is simply the interface through which the frontend, CLI, integrations and other parts communicate with the backend.
Database
SQLite + Drizzle ORM
Drizzle makes it easier for our TypeScript code to work with database tables.
We will begin with SQLite full-text search for reliable keyword-based retrieval. We can add local embeddings and vector search later.
Code understanding
Tree-sitter
Tree-sitter helps Buddy understand the structure of source code.
For example, instead of seeing a file as thousands of lines of text, Buddy can identify:
Functions.
Classes.
Imports.
Methods.
Syntax structures.
We can use it to build better code relationships and more accurate indexing.
Git support
simple-git or the Git CLI
Used to obtain repository information.
Buddy should initially use read-only Git operations wherever possible.
Integration
MCP TypeScript SDK
Used to expose Buddy's tools to coding agents.
Separate adapters will handle Claude Code and Codex configuration and lifecycle events.
7.2 Why I recommend a local web application first
There are two ways to build the visible application.
A desktop application.
A browser-based application running locally.
My recommendation is to initially build Buddy as a local web application.
For example:
buddy start
This launches Buddy's local backend and opens the application in the browser:
http://127.0.0.1:47321
The application is still running on the user's computer. It does not need to be hosted publicly.
Why start this way?
Faster development.
Easier debugging.
Easier frontend development.
Simple local communication.
No need to immediately handle desktop packaging.
The same backend can later serve a desktop application.
Later, we can package the same React interface using Tauri to create an installable desktop application.
That will give Buddy a more native desktop experience without requiring us to rewrite its core.
PART 8 — HOW THE DATABASE WILL BE DESIGNED
We need a proper data structure from the beginning.
The following is the initial proposed model, not a requirement to create dozens of tables immediately.
The key concept is that every project has its own associated knowledge.
8.1 Main database entities
Entity
What it represents
Project
An added software repository
File
A file discovered in the repository
Symbol
A class, function or other code element
Dependency
A relationship between two code elements
Memory
A stored piece of project knowledge
Decision
A specific architectural or technical choice
Session
One coding-agent working session
Event
An activity recorded during a session
Change
A modification to a file or group of files
Integration
A connected coding agent
Context Pack
A collection of information returned to an agent

8.2 Relationship between the entities
PROJECT
   │
   ├── FILES
   │    ├── SYMBOLS
   │    └── DEPENDENCIES
   │
   ├── MEMORIES
   │    └── DECISIONS
   │
   ├── SESSIONS
   │    └── EVENTS
   │         └── CHANGES
   │
   └── INTEGRATIONS
For example, a memory belongs to a project.
A session also belongs to a project.
A session can generate multiple events.
An event can be related to a file.
This lets us connect historical development activity with the current structure of the repository.
8.3 Important data-storage decisions
Project separation: Information from one repository must never accidentally appear in another repository's context.
Source tracking: Every important memory should record where it came from.
Timestamps: Store when information was created and when it was last updated.
Version awareness: Files and memories should be associated with repository state where possible, so Buddy can detect outdated information.
Deletion: When a user deletes a memory, it should actually become unavailable for retrieval, not merely disappear from the UI.
Backup: Buddy should support exporting and restoring its database.
8.4 Example memory record
A more complete memory record could contain:
{
  "id": "mem_001",
  "project_id": "project_001",
  "category": "architectural_decision",
  "title": "Authentication architecture",
  "content": "Preserve the existing JWT system.",
  "reason": "Compatibility with existing services.",
  "related_files": [
    "backend/auth.ts",
    "backend/middleware/session.ts"
  ],
  "source_session": "session_042",
  "source_agent": "claude-code",
  "confidence": "high",
  "status": "active",
  "created_at": "2026-10-31T10:00:00",
  "updated_at": "2026-10-31T10:00:00"
}
This is the kind of information that makes later context retrieval possible.
PART 9 — HOW WE WILL ACTUALLY CONNECT CLAUDE CODE AND CODEX
This deserves a separate explanation because it is fundamental to Buddy.
9.1 Why MCP is important
Imagine Claude is working on your project.
It needs some information that exists inside Buddy.
How does it obtain that information?
We give it access to Buddy's MCP server.
The MCP server exposes a set of tools.
An AI coding agent can discover and call the available tools using the protocol.
For example:
Tool name:
buddy_search_memory

Input:
{
  "query": "authentication architecture"
}

Output:
{
  "results": [
    {
      "title": "JWT architecture decision",
      "content": "Preserve existing JWT system."
    }
  ]
}
The coding agent gets the result and can use it as additional context.
9.2 Initial Buddy MCP tools
I recommend starting with these tools.
Tool
Purpose
buddy_get_project_overview
Get basic project information
buddy_search_memory
Search historical knowledge
buddy_get_decisions
Retrieve important project decisions
buddy_search_code
Search code and relevant symbols
buddy_get_file_context
Understand a particular file
buddy_get_related_files
Find connected components
buddy_check_change_impact
Analyse potential effects of a change
buddy_remember
Save useful project knowledge
buddy_get_recent_activity
Retrieve recent recorded development activity

These tool names are proposed names. Their exact input and output formats will be finalised during implementation.
A critical rule
We should not expose 40 different MCP tools just because we can.
Too many tools can make it difficult for the coding agent to select the right one.
The initial set should remain small, clearly described and focused.
9.3 How hooks work
MCP is excellent for explicit requests from an agent.
Hooks help Buddy automatically notice relevant activity.
Consider a session-ending event.
The supported hook can notify Buddy.
Buddy then updates the recorded session status.
Similarly, when a coding agent modifies a file, Buddy can receive an event and update its activity information.
The exact events supported will differ between adapters.
9.4 One important engineering decision: never break the coding session
Buddy should be a supplementary system.
Suppose Buddy is closed, its database is temporarily unavailable, or its backend crashes.
Claude Code or Codex must still be able to function normally.
Therefore:
Session-logging hooks should have short timeouts.
Failed logging should not prevent file editing.
Events can be queued for retry when appropriate.
MCP errors should be reported clearly without corrupting agent configuration.
Buddy should not intercept destructive operations in its first release.
We will call this a fail-open integration design: Buddy's failure must not bring down the user's coding workflow.
9.5 Integration setup commands
The CLI could eventually support commands such as:
buddy init
Initialise Buddy.
buddy start
Start the local application.
buddy add .
Add the current repository.
buddy connect claude
Connect Claude Code.
buddy connect codex
Connect Codex.
buddy doctor
Check installation and diagnose integration problems.
buddy backup
Create a local backup.
The final command set will be refined as development progresses.
PART 10 — THE AI/ML COMPONENTS: WHERE THE INTELLIGENCE ACTUALLY COMES FROM
I want to spend some time here because Buddy should be an AI-powered product, but we shouldn't force machine learning into places where normal programming is more reliable.
There is a difference between:
A system that uses AI.
A system that uses machine learning.
A system that simply performs ordinary data processing.
Buddy will use all three where they make sense.
10.1 Component 1 — Semantic memory search
Suppose a developer searches:
Why did we change the way database connections are managed?
The exact phrase may not exist anywhere in Buddy's memory.
But there might be a saved memory saying:
We introduced connection pooling because opening new connections for each request caused resource exhaustion.
A normal keyword search might not find it.
Semantic search can find it because the two sentences have similar meanings.
How it works
MEMORY INFORMATION
       │
       ▼
TEXT PROCESSING
       │
       ▼
EMBEDDING MODEL
       │
       ▼
NUMERICAL REPRESENTATION
       │
       ▼
VECTOR STORAGE
       │
       ▼
SEARCH BY MEANING
An embedding model converts text into a numerical representation that captures some of its meaning.
Two related pieces of information can have similar representations even when they use different words.
What should we use?
For the first release:
SQLite FTS5 for keyword search.
Metadata and relationship-based ranking.
Then:
A local embedding model for semantic retrieval.
Vector storage using an appropriate SQLite extension or a separate local vector store.
This avoids making the first installation unnecessarily complicated.
10.2 Component 2 — Intelligent context selection
Buddy should determine which information is relevant to a coding task.
This is a ranking problem.
Example:
The task is:
Add a password-reset endpoint.
Buddy finds 50 potentially related pieces of information.
It should rank them:
Information
Relevance
Authentication architecture decision
Very high
Password-reset service file
Very high
Email notification service
High
Previous token-expiry bug
High
Frontend styling conventions
Low
Database backup configuration
Low

The top results are included in the context pack.
Initially, we can use a combination of rules, search relevance and dependency relationships.
Later, we could train or fine-tune a small ranking model using relevance feedback.
10.3 Component 3 — Change-risk prediction
Initially, this is a rule-based system.
Later, we can introduce supervised machine learning.
A supervised ML model learns from examples where the correct outcome is known.
In Buddy's case, examples could look like:
Historical change:

Files modified:
auth.ts
session.ts

Number of dependents:
8

Tests run:
2

Outcome:
Regression detected
Another example:
Historical change:

Files modified:
header.tsx

Number of dependents:
1

Tests run:
5

Outcome:
No regression observed
Over time, Buddy can collect a dataset of changes and their observed outcomes.
We could then train a model to predict whether a proposed change deserves additional scrutiny.
Potential models:
XGBoost.
Random Forest.
Gradient Boosted Trees.
Logistic Regression as a baseline.
We should compare these models rather than automatically choosing a complex one.
Where will the training data come from?
This is important.
We do not need to download a large random Kaggle dataset.
Buddy naturally creates a relevant dataset through development activity, provided the user enables collection and supplies appropriate outcome labels.
Potential data sources:
Git changes.
Test outcomes.
Failed builds.
Reverted commits.
Repeated failures.
Reported regressions.
Related files.
Change size.
Historical project incidents.
However, a failed test does not automatically mean a regression caused by the current change. Buddy will need to associate outcomes carefully, and users should be able to mark whether a reported issue was actually related.
This is why the first risk indicator must remain transparent and rule-based.
We should not claim that a model predicts a 90% chance of failure before we have enough reliable, labelled examples to justify that number.
10.4 Component 4 — Memory extraction
Buddy can identify potentially reusable information from development sessions.
For example, after a task the system may identify:
A new architecture decision.
A repeated debugging issue.
A project convention.
A new technical restriction.
A solution worth retaining.
The extraction can initially use structured agent-assisted summaries and simple rules.
An optional local or user-configured language model can be introduced later.
The important thing is that the resulting memory is reviewable and linked to its source.
10.5 What about training our own AI model?
We do not need to train a large foundation model.
That would waste time and computing resources.
We should use existing models where necessary and build the intelligence around our own problem.
The actual research opportunities are:
Better retrieval ranking for coding context.
Predicting change impact.
Detecting stale or contradictory project knowledge.
Learning which memories are useful for different types of coding tasks.
Identifying recurring failure patterns in agent-generated changes.
These are much more realistic and relevant directions.
PART 11 — DATA COLLECTION AND PRIVACY
This is a major product decision.
Developers work with private repositories, credentials, API keys, proprietary code and confidential information.
Buddy should be designed with privacy as a core feature, not as an afterthought.
11.1 Local-first architecture
The first version should run entirely on the developer's computer.
YOUR COMPUTER
│
├── Your code repository
│
├── Claude Code / Codex
│
└── Buddy
    ├── Frontend
    ├── Backend
    ├── Database
    ├── Memory
    └── Analysis
No cloud account should be required for the core product.
No external server should receive your source code by default.
11.2 What information does Buddy collect?
We should divide the data into three groups.
Data
Initial policy
Repository structure and file metadata
Local indexing after permission
Memory records and project decisions
Local storage
Session event metadata
Collected when supported and enabled
Raw prompts and transcripts
Off by default
Environment variables and credentials
Never intentionally collected
Raw terminal output
Not stored by default
Git diff metadata
Local, subject to configured exclusions

Important security rules
Rule 1: Respect .gitignore.
Ignored directories and files should normally be excluded from indexing.
There must also be explicit Buddy exclusions.
Rule 2: Ignore secrets.
Buddy should identify and exclude common secret files and patterns, such as .env, credentials and private keys.
Rule 3: Redact sensitive event details.
A hook may receive more information than Buddy needs.
We should use an allowlist of fields that are permitted to enter Buddy's database.
For example, record the command category and exit code, rather than saving an arbitrary command with its complete arguments.
Rule 4: Do not read outside the selected project without permission.
Rule 5: Give users control over retention and deletion.
Rule 6: No telemetry upload by default.
11.3 How Buddy protects the local application
Because our local API will be accessible through a browser, we must not assume that localhost is automatically safe from every security issue.
We should:
Bind the API to 127.0.0.1, not all network interfaces.
Use a random local authentication token for requests from hooks and integrations.
Validate input from every integration.
Restrict file access to registered project roots.
Prevent path traversal.
Validate browser-origin requests.
Avoid logging sensitive values.
Store application configuration with appropriate operating-system permissions.
SQLite does not automatically encrypt its database.
We should not falsely advertise the initial database as encrypted. We can protect it through filesystem permissions and consider optional encryption in a later release.
11.4 User privacy controls in the UI
The user should have direct access to:
What Buddy has indexed.
What information it has stored.
Which sessions it has recorded.
Which agent integrations are active.
Which folders are excluded.
How long raw event information is retained.
Backup and delete controls.
The user should never have to search through configuration files just to understand what Buddy knows about a project.
PART 12 — SOFTWARE REQUIREMENTS SPECIFICATION (SRS)
This section turns the product concept into requirements that a developer can implement and test.
It is divided into functional requirements, which describe what Buddy must do, and non-functional requirements, which describe how well and how safely it must do it.
12.1 Functional requirements
Priority definitions: P0 = essential for first usable release; P1 = important next addition; P2 = future enhancement.
ID
Requirement
Priority
FR-01
User can add a local project folder
P0
FR-02
Buddy can inspect and index supported repository files
P0
FR-03
User can view project information in a dashboard
P0
FR-04
Buddy can read Git branch, commits and changes
P0
FR-05
Buddy can store structured project memories
P0
FR-06
User can create, edit, search and delete memories
P0
FR-07
Buddy exposes memory tools through MCP
P0
FR-08
User can connect Claude Code
P0
FR-09
Buddy can record supported Claude session events
P0
FR-10
User can view historical sessions
P0
FR-11
Buddy can provide project context to an agent
P0
FR-12
Buddy can connect Codex through an independent adapter
P1
FR-13
Buddy can construct a code dependency graph
P1
FR-14
User can explore architecture visually
P1
FR-15
Buddy can identify files affected by a change
P1
FR-16
Buddy can display an explainable rule-based risk indicator
P1
FR-17
User can search across sessions, memories and files
P1
FR-18
Buddy can suggest memories for user approval
P1
FR-19
Buddy supports backup and restoration
P1
FR-20
Buddy provides intelligent retrieval with embeddings
P2
FR-21
Buddy learns project-specific failure patterns
P2
FR-22
Buddy supports team-level project knowledge
P2

The priorities are proposed release planning. We can adjust them after implementation discovery.
12.2 Non-functional requirements
These define the quality of the application.
Area
Requirement
Performance
Dashboard should feel responsive during normal local use
Startup
Target a local application startup within a few seconds on a typical development machine
Search
Common indexed searches should return quickly
Privacy
No cloud transmission of project code by default
Reliability
Buddy failures must not break the coding agent's core workflow
Scalability
Support multiple locally registered projects
Maintainability
Use separate modules for memory, sessions, indexing and integrations
Compatibility
Test supported operating systems and agent versions explicitly
Usability
Common tasks should be accessible without requiring CLI knowledge
Accessibility
Keyboard navigation, readable contrast and clear focus states
Data integrity
Database changes must be safe and recoverable
Observability
Provide diagnostic logs without leaking secrets

These are initial targets. Actual performance will be benchmarked with representative repositories.
12.3 User roles and permissions
The first release has a simple user model.
Local developer: The person who controls Buddy.
They can:
Add projects.
Connect agents.
Create and delete memories.
Inspect sessions.
Change settings.
Manage data.
There is no need for registration, login or a cloud user-management system in version one.
Team roles, shared access and permissions can be introduced later.
PART 13 — DETAILED USER WORKFLOWS
This section explains how individual operations should work from beginning to end.
13.1 Workflow A: Add a project
User opens Buddy
       ↓
Clicks "Add Project"
       ↓
Selects local folder
       ↓
Buddy requests access
       ↓
Checks for Git repository
       ↓
Reads supported files
       ↓
Scans project structure
       ↓
Builds initial index
       ↓
Saves project metadata
       ↓
Opens Project Dashboard
Expected result: The user can open Buddy and understand basic repository structure without manually configuring every folder.
13.2 Workflow B: Save a memory
Agent or user identifies
important information
       ↓
Memory suggestion created
       ↓
Buddy checks for duplicate
or conflicting records
       ↓
User reviews it
       ↓
User approves / edits / rejects
       ↓
Memory stored in database
       ↓
Memory becomes searchable
       ↓
Agent can retrieve it later
Expected result: Knowledge from previous development becomes reusable.
13.3 Workflow C: Coding-agent session
Developer starts Claude Code
       ↓
Buddy detects supported session event
       ↓
Session record created
       ↓
Agent can retrieve context through MCP
       ↓
Developer works normally
       ↓
Buddy receives supported activity events
       ↓
Files and changes are associated
       ↓
Session ends
       ↓
Summary and memory suggestions
are prepared where possible
       ↓
Session becomes available in dashboard
Expected result: The user gets a meaningful historical record of the coding session.
13.4 Workflow D: Change analysis
Agent modifies a file
       ↓
Buddy identifies the modification
       ↓
Reads current Git diff
       ↓
Examines dependency relationships
       ↓
Checks related memories
       ↓
Examines test information
       ↓
Calculates rule-based attention score
       ↓
Displays explanation in Changes page
Expected result: The user can understand the potential impact of a change and why Buddy considers it important.
13.5 Workflow E: Context retrieval
Agent receives a task
       ↓
Agent requests project context
       ↓
Buddy searches relevant memories
       ↓
Buddy searches code structure
       ↓
Buddy retrieves related decisions
       ↓
Information ranked
       ↓
Context pack created
       ↓
Agent receives concise result
Expected result: The agent receives relevant historical knowledge without needing the entire project history.
PART 14 — TECHNICAL DETAILS AND INTERNAL COMPONENT DESIGN
Now we'll get slightly deeper into implementation, without assuming that the reader needs to be an expert.
14.1 Recommended repository structure
We should use a monorepo.
A monorepo simply means keeping different parts of Buddy inside one main development repository.
It helps us maintain shared types, interfaces and utilities.
Proposed structure:
buddy/
│
├── apps/
│   │
│   ├── web/
│   │   └── React frontend
│   │
│   └── server/
│       └── Local backend
│
├── packages/
│   │
│   ├── database/
│   │   └── SQLite setup and schemas
│   │
│   ├── core/
│   │   └── Shared business logic
│   │
│   ├── indexing/
│   │   └── Repository indexing
│   │
│   ├── memory/
│   │   └── Memory management
│   │
│   ├── analysis/
│   │   └── Dependency and risk analysis
│   │
│   ├── mcp/
│   │   └── MCP server
│   │
│   ├── adapters/
│   │   ├── claude/
│   │   └── codex/
│   │
│   └── shared/
│       └── Shared types and validation
│
├── cli/
│   └── Buddy CLI
│
├── tests/
│
├── docs/
│
├── package.json
├── pnpm-workspace.yaml
└── README.md
We don't need to build every package at the beginning.
This is the intended structural direction.
14.2 Local backend endpoints
The frontend will communicate with the backend through an API.
For example:
Endpoint
Purpose
GET /api/projects
List projects
POST /api/projects
Add a project
GET /api/projects/:id
Get project details
GET /api/memories
Retrieve memories
POST /api/memories
Create a memory
PATCH /api/memories/:id
Update a memory
DELETE /api/memories/:id
Delete a memory
GET /api/sessions
Retrieve sessions
GET /api/sessions/:id
Retrieve session details
GET /api/codebase/graph
Retrieve dependency graph
GET /api/changes
Retrieve change analysis
GET /api/integrations
Get agent connection status
POST /api/integrations/connect
Configure an integration

These are proposed API routes. We can refine the naming and payload formats as we implement the services.
14.3 Real-time updates
The dashboard should update when relevant activity happens.
For example:
Claude modifies a file.
Buddy receives an event.
The backend records it.
The Sessions page updates.
The dashboard reflects the new activity.
We can initially use Server-Sent Events (SSE) or WebSockets for updates.
SSE is a simpler one-way stream from the backend to the frontend. Since most dashboard updates are delivered in one direction, it is a good starting choice.
14.4 Background indexing
We should not make the UI wait while Buddy analyses a large repository.
Repository indexing should run as a background task.
For example:
INDEXING

Scanning files            Complete
Reading package metadata  Complete
Parsing source files      In progress
Building relationships    Pending
Updating search index     Pending

Progress: 68%
The user can continue navigating Buddy while this takes place.
If indexing fails, Buddy should display the reason and offer a retry.
14.5 Incremental updates
We must avoid rescanning the entire repository every time one file changes.
Instead:
Detect changed files.
Identify which files are affected.
Re-parse the relevant files.
Update their relationships.
Update search information.
Refresh the dashboard.
This makes Buddy much more efficient.
PART 15 — ERROR HANDLING AND EDGE CASES
A good software requirements document should also describe what happens when things go wrong.
Here are the cases we should plan for.
Situation
Expected Buddy behaviour
Claude Code not installed
Offer manual setup instructions
Codex not installed
Show integration as unavailable
Backend stops unexpectedly
Agent workflow continues; Buddy shows disconnected status
MCP connection fails
Display a diagnostic error and reconnection option
Database unavailable
Preserve recoverable data and report the problem
Indexing fails
Mark affected files as not indexed and allow retry
Repository folder moved
Ask user to locate the new folder
File deleted from Git
Remove stale index entry after verification
Invalid memory data
Reject it with a clear validation message
Duplicate memory submitted
Suggest merging or updating
Conflicting memory detected
Show both records for user review
Agent version changes
Run compatibility checks before modifying configuration
Hook runs after Buddy stops
Ignore or queue safely without disrupting the agent
Huge repository
Apply indexing exclusions and incremental processing

15.1 Special case: multiple agents working on one project
Suppose Claude and Codex are both connected to the same repository.
Buddy must distinguish their sessions.
A session record should contain the agent's identity and a unique session reference when available.
The system must not assume that all file modifications belong to the most recently active agent.
We should use event metadata, timestamps, and agent-specific identifiers to associate activities correctly.
If attribution is uncertain, show it as unknown rather than inventing an agent identity.
15.2 Special case: memory becoming outdated
Suppose Buddy stores:
auth.ts handles all authentication logic.
Three months later, the application is redesigned.
That statement may no longer be true.
Buddy should be able to flag memories as potentially outdated when:
Their referenced files no longer exist.
The files have changed substantially.
A new decision conflicts with the stored information.
The user marks the memory as obsolete.
It should suggest verification instead of silently assuming the old memory remains correct.
PART 16 — THE FIRST VERSION: WHAT EXACTLY ARE WE GOING TO BUILD?
This is probably the most important planning decision.
We have a fairly large product vision. It would be a mistake to try to build all of it simultaneously.
I want us to establish a clear MVP.
MVP means Minimum Viable Product. In ordinary language, this is the smallest version of a product that is complete and useful enough for a real person to use.
It does not mean an ugly prototype with half-working buttons.
Our first version should already look and feel like a proper application.
16.1 Buddy v1.0 — Final proposed scope
First release
Feature
Included in first release?
Premium dashboard UI
Yes
Add and manage local projects
Yes
Basic repository indexing
Yes
Project overview
Yes
Memory creation and management
Yes
Keyword-based memory search
Yes
MCP server
Yes
Claude Code integration
Yes
Session event recording
Yes
Session history and timeline
Yes
Recent Git changes
Yes
Basic codebase structure view
Yes
Codex integration
Yes, through the next verified adapter release
Visual dependency graph
Basic version
Explainable change-risk indicator
Basic version
Semantic search with embeddings
Next enhancement
ML-based risk prediction
Future enhancement
Cloud synchronisation
No
Team collaboration
No
Multi-agent orchestration
No
Automatic code modification
No

I recommend implementing the Codex adapter immediately after the Claude adapter, rather than waiting until much later. The underlying product architecture should support both from the beginning.
What makes this version useful?
Let's imagine you install Buddy today.
You should be able to:
Add your project.
See a visually appealing overview.
Let Buddy understand its basic code structure.
Save important development knowledge.
Connect Claude Code.
Ask Claude to retrieve stored knowledge.
See recorded coding sessions.
Examine changes and recent activity.
Search previous memories.
Understand basic dependencies and potential change risks.
That is already a real developer productivity application.
PART 17 — DEVELOPMENT ROADMAP: FROM ZERO TO A WORKING PRODUCT
Let's divide the development into practical stages.
The estimates below are rough planning estimates for a focused solo development effort, not guaranteed delivery times. A polished interface and reliable integration testing will take longer than simply making a demonstration work once.
Buddy development roadmap
Phase 0 — Product foundation
Planning
Finalise requirements, repository structure, database model, UI design system and architecture.
Phase 1 — Visual application
Frontend
Build the complete navigation, project dashboard, memory screen, sessions screen, integrations and settings.
Establish the visual identity and reusable components.
Phase 2 — Buddy Core
Backend
Implement the local server, SQLite database, project management, repository indexing, Git reading and core APIs.
Phase 3 — Memory Engine
Intelligence
Implement memory creation, editing, deletion, deduplication, search, source references and context-pack generation.
Phase 4 — Claude Code integration
Agent integration
Implement MCP tools, supported hooks, automatic setup, session logging and diagnostics.
Phase 5 — Codex integration
Second adapter
Add the Codex adapter, configuration support, lifecycle-event recording and integration testing.
Phase 6 — Codebase and change intelligence
Analysis
Add dependency mapping, architecture graph, recent changes and the transparent risk indicator.
Phase 7 — Quality and release
Release preparation
Test installation, privacy, error recovery, backups, performance and cross-platform behaviour.
An indicative effort breakdown
Stage
Estimated focused effort
Foundation and design
1–2 days
Frontend and core UI
3–5 days
Backend and database
3–5 days
Indexing and memory
3–4 days
Claude integration
2–4 days
Codex integration
2–4 days
Codebase graph and risk
3–5 days
Testing and release preparation
3–4 days

Some stages can overlap, and the estimates will depend on how much code we generate with Claude Code.
A realistic initial planning envelope is approximately 3–5 focused weeks for a polished and properly integrated first release.
We can get a smaller working prototype earlier, but I would rather build a dependable foundation than rush into a collection of incomplete features.
17.1 What should we develop first, in practical terms?
Here is the precise order I would use.
First: Establish the application shell.
Build the sidebar, top navigation, project switcher, dashboard, theme system and design components.
Second: Establish data persistence.
Make sure Buddy can create projects and save information to SQLite.
Third: Build the Memory module.
The memory feature is the core reason for building Buddy, so it should become functional early.
Fourth: Build the local MCP server.
Expose the memory and project-context functions to Claude.
Fifth: Implement hooks.
Capture supported session events and populate the Sessions interface.
Sixth: Add Codex.
Reuse the core services and implement a separate adapter.
Seventh: Complete codebase intelligence and change analysis.
Eighth: Test everything with actual development repositories.
PART 18 — TESTING AND QUALITY ASSURANCE
We should not consider Buddy complete just because the UI looks good and the demo works.
It needs proper testing.
18.1 Testing categories
Type
What we test
Unit testing
Individual services and functions
Integration testing
Communication between modules
Database testing
Saving, updating and deleting information
MCP testing
Agent tool requests and responses
Hook testing
Session events and file events
UI testing
Navigation, interactions and error states
Security testing
Access restrictions and sensitive data
Performance testing
Indexing and search speed
Recovery testing
Backend shutdown and database restoration

Recommended tools
Vitest for unit tests.
Playwright for browser-based end-to-end testing.
Testing Library for frontend interactions.
Fixture-based tests for Claude and Codex event formats.
We should also create sample repositories that contain realistic code structures, dependencies, tests and Git histories.
18.2 Acceptance criteria
These are conditions that must be met before we can call the initial release usable.
Requirement
How we verify it
Project onboarding
A new local repository can be added successfully
Indexing
Supported files and project metadata are indexed
Memory
User can create, edit, search and delete memories
Agent integration
Claude can access Buddy's MCP tools
Codex integration
Codex can access Buddy's supported tools through its adapter
Event tracking
Supported session events appear with correct timestamps
Context retrieval
The agent receives relevant stored project information
Privacy
Core operations work without uploading project data
Reliability
Closing Buddy does not stop the coding agent from functioning
UI/UX
Navigation, forms, search and empty/error states work properly
Backup
Local data can be exported and restored

A particularly important test
We need to conduct this experiment:
Add a new project to Buddy.
Save an architectural decision.
Close Claude Code completely.
Restart the computer or restart Buddy.
Open a fresh Claude Code session.
Ask a question related to the stored decision.
Have Claude retrieve the information through Buddy.
Confirm that the correct historical decision is returned.
This proves that Buddy provides actual persistent memory, rather than simply passing context around within one session.
PART 19 — A COMPLETE PRODUCT DEMONSTRATION
Now imagine demonstrating Buddy to a developer, potential employer, technical interviewer or someone evaluating the project.
I want the demonstration to tell a coherent story.
The demo scenario
We have an existing full-stack application.
It uses:
React frontend.
Node.js backend.
PostgreSQL.
JWT-based authentication.
Several API services.
Buddy has indexed the repository and Claude Code is connected.
Scene 1 — Open the application
The dashboard appears.
The user sees:
Project information.
Current branch.
Recent development sessions.
Stored memories.
Agent connection status.
Recent code changes.
Scene 2 — Open the architecture graph
The user navigates to Codebase.
Buddy displays:
React Frontend
       │
       ▼
API Layer
       │
       ▼
Authentication
       │
       ▼
User Service
       │
       ▼
PostgreSQL
The user clicks Authentication and sees associated files, dependencies and previous changes.
Scene 3 — Ask Claude to make a change
The user requests:
Implement Google OAuth authentication.
Claude begins working.
Buddy supplies the relevant context:
Existing JWT architecture.
Authentication-related memories.
Previous implementation issues.
Relevant files.
Scene 4 — Watch the session
The user opens Buddy's Sessions section.
The activity timeline updates.
Files are shown as Claude inspects and modifies them.
Scene 5 — Examine the change
Buddy identifies that several authentication-related files have been modified.
The Changes section displays:
Files touched.
Dependencies affected.
Related tests.
Existing architectural decisions.
Risk factors.
Scene 6 — Save a new decision
During development, the team decides that all OAuth providers must use a common interface.
This is saved as a new memory.
Scene 7 — Start a fresh session
A few days later, the user asks Claude to add another OAuth provider.
Buddy retrieves the previous decision.
Claude can continue development with the correct historical information.
The final product experience
One project. One persistent memory. Multiple coding agents.
Buddy becomes the knowledge layer that stays with your project regardless of which coding agent you use or how many sessions you start.
PART 20 — WHAT WE CAN ADD AFTER THE FIRST RELEASE
The first release establishes the foundation. Once Buddy has been used in real projects, we can expand it.
I would divide future development into four directions.
20.1 Buddy Intelligence
This is where we introduce more advanced AI and ML.
Potential features:
Semantic memory retrieval.
Intelligent context ranking.
Stale-memory detection.
Contradiction detection.
Personalised context selection.
Learned change-risk prediction.
Automatic identification of repeated failure patterns.
20.2 Buddy Observatory
Make development activity even more visual.
Possible additions:
Agent performance analytics.
Task completion history.
Test failure patterns.
Change frequency.
Development timelines.
Agent comparison.
Project health trends.
We must distinguish observable performance metrics from claims about model intelligence. For example, successful test runs can be measured, but a meaningful productivity comparison needs a carefully defined evaluation method.
20.3 Buddy Team
This would be a major expansion.
Imagine several developers working on the same codebase.
One developer makes a technical decision.
Another developer starts working with Codex.
Buddy makes the relevant decision available to that developer's coding agent.
Potential additions:
Shared memory.
Team decisions.
Shared architecture documentation.
Developer ownership.
Team activity.
Access permissions.
Shared project intelligence.
This could turn Buddy into an actual engineering knowledge platform.
20.4 Buddy Ecosystem
Longer-term possibilities:
GitHub integration.
Pull request change-impact reports.
CI/CD integration.
IDE extensions.
VS Code support.
Additional coding-agent integrations.
Optional cloud backup.
Plugin ecosystem.
Desktop application packaging.
Team administration.
None of these should delay the first product.
PART 21 — RISKS, LIMITATIONS AND DECISIONS WE MUST GET RIGHT
A proper product plan must acknowledge where things can go wrong.
Risk
Why it matters
Our approach
Coding-agent integration changes
Agent configuration and events evolve
Separate adapters, version checks and compatibility tests
Incorrect memories
Bad historical context can mislead an agent
Evidence, user approval and editable records
Too much context
Can waste the agent's available context
Small ranked context packs
Incomplete code analysis
Static analysis cannot understand every runtime relationship
Label detected and inferred dependencies
False risk warnings
A rule-based score is not an actual failure probability
Show the reason for every score
Large repositories
Initial indexing may become slow
Incremental indexing and exclusions
Privacy concerns
Source code can be sensitive
Local-first architecture and strict data controls
UI complexity
Too many metrics can overwhelm developers
Progressive disclosure and user-controlled detail
Integration failure
Buddy must not interrupt coding
Fail-open event capture and diagnostics

Three particularly important product decisions
Decision 1 — Buddy must not become an uncontrolled autonomous agent.
Its job is to provide context, analyse information and make recommendations. The user remains in control of code changes.
Decision 2 — Buddy's memory must have sources.
A memory with no indication of where it came from is difficult to trust.
Decision 3 — The UI is part of the product, not an optional finishing touch.
We should design and test the frontend alongside the backend from the beginning.
PART 22 — HOW WE WILL MEASURE WHETHER BUDDY IS SUCCESSFUL
We should decide what success looks like.
I suggest using these measurements.
Metric
What it tells us
Memory retrieval relevance
Whether the agent retrieves useful historical information
Context usefulness
Whether retrieved context actually helps with tasks
Memory duplication rate
Whether the system stores too many repeated records
Memory freshness
Whether stored information remains accurate
Session capture completeness
Whether supported events are recorded correctly
Change-impact usefulness
Whether identified dependencies are relevant
Risk-warning usefulness
Whether users find the warnings actionable
Application responsiveness
Whether Buddy feels fast
Integration reliability
Whether the agent can consistently access Buddy
User interaction time
How quickly developers can find information

Some especially useful experiments would be:
Experiment A: Give Claude the same coding task with and without Buddy's stored historical context. Compare correctness, adherence to project decisions and time spent resolving previously known issues.
Experiment B: Evaluate memory search on a collection of manually labelled questions and relevant memories.
Experiment C: Evaluate change-impact detection against known dependency relationships and actual affected tests.
Experiment D: Compare the initial rule-based risk indicator with actual observed regression outcomes as the dataset grows.
This gives Buddy a credible research and evaluation component in addition to being a useful product.
PART 23 — EXACTLY HOW BUDDY WILL RUN ON A DEVELOPER'S COMPUTER
I want to make the deployment model particularly clear because this determines how the entire application will be organised.
23.1 Buddy's local operating model
When a user starts Buddy, we will run three main things.
1. Buddy Core
The central local process. It manages the database, project information, memory, indexing and APIs.
2. Buddy Interface
The frontend that displays the dashboard and receives user interactions.
3. Buddy Agent Connectors
The MCP server processes and hook scripts through which the coding agents interact with Buddy.
Conceptually:
                    COMPUTER
                         │
             ┌───────────┴────────────┐
             │                        │
             ▼                        ▼
       BUDDY CORE               BUDDY UI
       Node.js                 React + Vite
             │                        │
             │                   Local API
             │                        │
             └────────────┬───────────┘
                          │
                     buddy.db
                          │
             ┌────────────┴─────────────┐
             │                          │
             ▼                          ▼
        CLAUDE ADAPTER             CODEX ADAPTER
             │                          │
             ▼                          ▼
         Claude Code                   Codex
The actual agent adapters can run as separate local processes. They communicate with Buddy Core through the local API.
Why separate these processes?
Because each part has a different responsibility.
If the frontend closes, the backend can continue recording supported events.
If an MCP connection restarts, the Buddy database remains safe.
If an agent is disconnected, the user can still open their project dashboard.
If Buddy is stopped, Claude and Codex should still work normally.
This is a much more dependable architecture than putting everything into one large application process.
23.2 Installation experience
Eventually, the developer should simply download Buddy, install it, and launch it.
For early development, we can use:
pnpm install
pnpm dev
For running the built application:
buddy start
Buddy should:
Start the local backend.
Initialise the database if necessary.
Check whether indexing jobs are running.
Start the frontend.
Open the dashboard in the browser.
Display application health and integration status.
When the user closes the application, Buddy should shut down gracefully.
We can introduce background startup and a native desktop wrapper later.
23.3 What happens when the user connects an agent?
For Claude Code, Buddy will configure its MCP connection and supported hooks.
For Codex, Buddy will configure its MCP connection and supported hooks separately.
Each adapter needs its own configuration generator.
A key engineering detail: we should first read the existing configuration, modify only the necessary entries, preserve everything else, and keep a backup.
We must also make the setup reversible.
The user should be able to disconnect Buddy without breaking their existing agent configuration.
23.4 Will the agent automatically use Buddy?
This requires an important clarification.
Registering an MCP server makes tools available to the agent. It does not guarantee that the model will call those tools on every relevant task.
To improve reliability, Buddy's installation wizard should offer to add a small, clearly explained project instruction or agent skill.
For example:
When working on this project:

1. Consult Buddy when you need historical
   architecture decisions or debugging knowledge.

2. Retrieve relevant project context before
   making changes to sensitive components.

3. Save important new decisions through Buddy
   when they are explicitly established.

4. Do not treat an old memory as more authoritative
   than current verified code or user instructions.
The user must approve the addition.
We should not silently rewrite CLAUDE.md, AGENTS.md or other configuration files.
This approach combines automatic availability with an explicit instruction to use Buddy when relevant.
PART 24 — WHAT DATA WILL WE NEED TO BUILD BUDDY?
One of the original requirements was that the project should not depend on finding an enormous, difficult-to-obtain training dataset.
The good news is that Buddy's core data comes from the developer's own repository and development activity.
24.1 Data sources
Data source
Information obtained
Local repository
Files, folders and source code
Git
Changes, commits, branches and history
Coding-agent integrations
Supported activity and session events
Existing project documentation
Architecture and conventions
Developer input
Decisions, restrictions and memory corrections
Test execution
Observed test results
Stored memories
Historical project knowledge

No external training dataset is required for the basic product.
24.2 What data do we need for future ML?
For change-risk prediction, Buddy will need examples of:
Changes that caused regressions.
Changes that passed verification.
Files that frequently participate in failures.
Test results.
Reverts.
Developer-confirmed incidents.
For retrieval improvement, it can learn from:
Search queries.
Which memories developers open.
Which retrieved records are useful.
Which records developers reject as irrelevant.
Such feedback should be collected locally and with user consent.
This is particularly useful because we can eventually build models around real coding-agent workflows rather than training something unrelated to our actual application.
PART 25 — GLOSSARY: TECHNICAL TERMS EXPLAINED SIMPLY
This section is important because the product uses quite a few technical terms. Anyone reading the specification should understand them.
Term
Meaning in simple language
AI agent
An AI system that can perform multi-step tasks using tools
Claude Code
Anthropic's coding agent that works with a developer's repository
Codex
OpenAI's coding agent
MCP
A standard way for an AI application to communicate with external tools and services
Hook
A script or action triggered by a particular event
API
A defined way for two pieces of software to communicate
Backend
The part of an application that handles logic and data
Frontend
The visual part the user interacts with
Database
A place where information is stored in an organised way
SQLite
A lightweight database stored in a local file
Indexing
Examining a repository and building a searchable representation of it
Dependency
A relationship where one part of a program relies on another
Code graph
A visual representation of how parts of a codebase are connected
Git
A tool for tracking changes in source code
Commit
A recorded snapshot of code changes
Session
One coding-agent working period
Context
Information available to an AI agent while performing a task
Context pack
A selected bundle of information supplied to an agent
Embedding
A numerical representation of text or other data that captures useful meaning
Vector search
Searching for information based on similarity of meaning
Semantic search
Finding information by meaning rather than exact words
Model training
Teaching a machine-learning model from examples
Supervised learning
Learning from examples with known outcomes
Risk indicator
A score that highlights areas deserving additional attention
Monorepo
One main repository containing multiple application packages
Local-first
A product that processes and stores its primary information on the user's own device
Incremental indexing
Updating only the parts of a project that have changed
Adapter
A separate integration component that connects Buddy to a particular coding agent
SSE
A technology that sends live updates from a server to a browser
CLI
A command-line interface that accepts commands such as buddy start

PART 26 — FINAL PRODUCT DEFINITION
Let's bring the complete idea together.
BUDDY
Your coding agent's memory, map and mission control.
Claudette — The open-source desktop companion for Claude Code | Claudette
utensils.io
What it is
A local-first AI-powered developer intelligence platform that works alongside coding agents, provides persistent project memory, understands codebase relationships, records development activity and helps developers evaluate changes.
What problem it solves
Coding agents can perform complex development tasks, but developers still need a reliable way to preserve project knowledge, access historical context, understand agent activity and evaluate the potential impact of code changes.
What makes it valuable
A shared intelligence layer that remains available across coding sessions and different coding agents, presented through a visual interface designed specifically for developers.
Initial technologies
React · TypeScript · Vite · Tailwind · Node.js · Fastify · SQLite · Drizzle · Tree-sitter · Git · MCP
Initial integrations
Claude Code and OpenAI Codex.
Initial operating model
Local application, local database, local indexing and local agent communication.
Long-term direction
An intelligent engineering knowledge and observability platform for the entire agentic software-development lifecycle.
My final recommendation
There are three things I particularly want us to get right while building Buddy.
1. The visual experience must be excellent.
I don't want us to spend three weeks building backend functionality and then put together a dashboard in the last two days.
The interface should be planned from the beginning. It is one of Buddy's principal product features.
2. Memory must work reliably before advanced ML.
A perfectly designed architecture graph is impressive, but the ability to remember a technical decision from last month and correctly provide it to Claude today is the core value of this product.
That should be our first major technical milestone.
3. Build a genuine tool, not just a portfolio demonstration.
Every feature we implement should have an actual use case. You should be able to install Buddy on your own laptop, add your real projects, connect Claude Code, and use the application during everyday development.