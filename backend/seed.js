#!/usr/bin/env node


import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

try {
  await import('dotenv/config');
} catch {
  /* dotenv is optional; real environment variables work too */
}

const { Client } = pg;

// ------------------------------------------------------------- settings ----

const args = process.argv.slice(2);
const RESET = args.includes('--reset');
const SCHEMA_FILE = args.find((a) => a.startsWith('--schema='))?.slice('--schema='.length);
const DATABASE_URL = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL;

const DOMAIN = 'trainco.example'; // .example is reserved: no real mailbox can exist
const INSTRUCTOR_PASSWORD = process.env.SEED_INSTRUCTOR_PASSWORD ?? 'Instructor#2026';
const LEARNER_PASSWORD = process.env.SEED_LEARNER_PASSWORD ?? 'Learner#2026';

// Tables that carry user triggers (activity logging, guards, immutability).
const TRIGGER_TABLES = [
  'courses',
  'lessons',
  'enrollments',
  'lesson_progress',
  'course_activity',
  'alert_dismissals',
];

// ------------------------------------------------------------ randomness ----

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = mulberry32(20261209);
const rand = (a = 0, b = 1) => a + random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const chance = (p) => random() < p;
const pick = (items) => items[Math.floor(random() * items.length)];
const expo = (mean) => -Math.log(1 - random()) * mean;
function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function weightedIndex(weights) {
  let r = random() * weights.reduce((x, y) => x + y, 0);
  for (let i = 0; i < weights.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return weights.length - 1;
}
const weightedPick = (items, weightOf) => items[weightedIndex(items.map(weightOf))];

const assert = (cond, message) => {
  if (!cond) throw new Error(`Seed bug: ${message}`);
};

// ------------------------------------------------------------------ time ----

const NOW = Date.now();
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const ago = (days) => Math.round(NOW - days * DAY);

// Weeks start on Monday, UTC: the same cut the dashboard query uses.
function weekStartUTC(ms) {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY;
}
const THIS_WEEK = weekStartUTC(NOW);
const WEEKS = Array.from({ length: 8 }, (_, i) => THIS_WEEK - (7 - i) * WEEK); // oldest first
const WEEK0_START = WEEKS[0];

// Stable ids: the same name always gives the same uuid, so URLs survive a reseed.
function uid(kind, key) {
  const h = createHash('sha1').update(`trainco-seed:${kind}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ------------------------------------------------------------- content ----

const CATEGORY_NAMES = [
  'Onboarding',
  'Compliance',
  'Security',
  'Leadership',
  'Engineering',
  'Customer Support',
  'Health & Safety',
  'Productivity',
];

const INSTRUCTOR_SPECS = [
  { email: `instructor@${DOMAIN}`, name: 'Priya Sharma' },
  { email: `rahul.verma@${DOMAIN}`, name: 'Rahul Verma' },
  { email: `ananya.iyer@${DOMAIN}`, name: 'Ananya Iyer' },
];

const FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Ishaan', 'Kabir', 'Reyansh', 'Arjun', 'Rohan', 'Neha', 'Priyanka',
  'Sneha', 'Kavya', 'Meera', 'Isha', 'Tanvi', 'Riya', 'Maya', 'Sofia', 'Liam', 'Noah', 'Emma',
  'Olivia', 'Lucas', 'Mia', 'Daniel', 'Hannah', 'Omar', 'Fatima', 'Chen', 'Mei', 'Yuki', 'Carlos',
];
const LAST_NAMES = [
  'Patel', 'Singh', 'Gupta', 'Mehta', 'Nair', 'Reddy', 'Kapoor', 'Joshi', 'Bose', 'Desai', 'Khan',
  'Malhotra', 'Smith', 'Johnson', 'Garcia', 'Martinez', 'Kim', 'Tanaka', 'Silva', 'Okafor',
  'Haddad', 'Novak', 'Rossi', 'Berg',
];

/*
 * Course specs. Lessons are listed in their ORIGINAL order, as [title, body].
 *   *Days     = how many days ago the event happened.
 *   ops       = later changes: { type:'remove', index, days } removes lessons[index];
 *               { type:'move', from, to, days } moves a lesson (1-based positions).
 *   target    = how many learners to aim for (story rows count towards it).
 *   mix       = [share completed, share in progress] for the generated learners.
 */
const COURSES = [
  {
    key: 'welcome', title: 'Welcome to TrainCo: Company Onboarding', category: 'Onboarding', owner: 0,
    description: 'Everything a new colleague needs in the first two weeks: who we are, how we work, the tools we use and where to get help.',
    createdDays: 165, publishedDays: 150, target: 44, mix: [0.7, 0.18],
    lessons: [
      ['Welcome from the leadership team', 'A short note from our CEO on who we are, where we are heading and what we expect from every new colleague.'],
      ['How the company is organised', 'Teams, reporting lines and who to ask for what, with the org chart and a map of our offices.'],
      ['Your first week checklist', 'Laptop, accounts, badge and payroll: everything to finish before Friday, with an owner for each item.'],
      ['Tools we use every day', 'Chat, email, calendar, the wiki and the ticketing system, and the etiquette for each.'],
      ['Working hours, leave and holidays', 'How to request leave, public holidays by country and how on-call cover is arranged.'],
      ['Benefits and expenses', 'Health cover, the learning budget and how to claim an expense in under two minutes.'],
      ['Who to ask for help', 'The buddy system, HR partners and the internal help desk, and what a good question looks like.'],
    ],
  },
  {
    key: 'conduct', title: 'Code of Conduct & Ethics (Mandatory)', category: 'Compliance', owner: 1,
    description: 'Mandatory annual course covering respect at work, conflicts of interest, gifts and how to raise a concern safely.',
    createdDays: 150, publishedDays: 140, target: 48, mix: [0.6, 0.25],
    lessonEdits: [[2, 75]],
    lessons: [
      ['Why we have a code of conduct', 'What the code is for, who it applies to and what happens when it is not followed.'],
      ['Respect and inclusion at work', 'Practical examples of inclusive behaviour, and what harassment looks like in a hybrid workplace.'],
      ['Conflicts of interest', 'How to recognise one, when to declare it and who decides what happens next.'],
      ['Gifts, hospitality and bribery', 'Our limits on gifts, how to record hospitality and the red flags that mean stop and ask.'],
      ['Speaking up: raising a concern', 'The channels available, how reports are handled and our promise of no retaliation.'],
      ['Final acknowledgement', 'Confirm you have read and understood the code. This lesson completes the course.'],
    ],
  },
  {
    key: 'infosec', title: 'Information Security Essentials', originalTitle: 'InfoSec Basics', category: 'Security', owner: 1,
    description: 'Passwords, phishing, multi-factor authentication and safe handling of company data. Short, practical and required for all staff.',
    createdDays: 135, publishedDays: 120, target: 38, mix: [0.48, 0.3],
    edit: { days: 100 },
    ops: [{ type: 'remove', index: 3, days: 40 }],
    lessons: [
      ['Why security is everyone\'s job', 'Real incidents from the last year and the small habits that would have stopped them.'],
      ['Strong passwords and password managers', 'Length beats complexity. Set up the company password manager in five minutes.'],
      ['Spotting phishing emails', 'Six giveaways in a suspicious message, with ten real examples to practise on.'],
      ['Legacy VPN client setup (retired)', 'Instructions for the old VPN client, replaced by single sign-on.'],
      ['Multi-factor authentication', 'Why a second factor matters and how to enrol a phone or a hardware key.'],
      ['Safe use of personal devices', 'What is allowed on your own phone or laptop, and what must stay on company hardware.'],
      ['Handling sensitive data', 'Classifying data, sharing it safely and deleting it when it is no longer needed.'],
      ['Reporting a security incident', 'Who to tell, how fast and what to preserve. Reporting early is never penalised.'],
    ],
  },
  {
    key: 'gdpr', title: 'Data Protection & GDPR Fundamentals', category: 'Compliance', owner: 2, publishedBy: 0,
    description: 'The principles of data protection law in plain language, with what they mean for day-to-day work with customer and employee data.',
    createdDays: 105, publishedDays: 95, target: 26, mix: [0.4, 0.3],
    lessonEdits: [[3, 60]],
    lessons: [
      ['What counts as personal data', 'Names, emails and also less obvious identifiers such as device ids and location data.'],
      ['The seven GDPR principles', 'Lawfulness, purpose limitation, minimisation, accuracy, storage limits, security and accountability.'],
      ['Lawful bases for processing', 'Consent, contract, legal obligation and legitimate interest, and how to choose between them.'],
      ['Data subject rights', 'Access, correction, erasure and portability requests, and the one-month response clock.'],
      ['Breach notification in 72 hours', 'What counts as a breach and the steps that must happen inside three days.'],
      ['Working with vendors and processors', 'Due diligence questions and the contract clauses we always require.'],
    ],
  },
  {
    key: 'hs', title: 'Workplace Health & Safety', category: 'Health & Safety', owner: 2,
    description: 'Safe workstations, fire evacuation, first aid basics and how to report accidents, in the office and at home.',
    createdDays: 140, publishedDays: 130, target: 30, mix: [0.62, 0.22],
    lessons: [
      ['Your workstation setup', 'Chair, screen and keyboard positions that prevent strain, with a two-minute self-check.'],
      ['Fire safety and evacuation', 'Know your exits, assembly points and what to do if the alarm sounds.'],
      ['First aid basics', 'Who the first aiders are, where the kits are and the first three things to do in an emergency.'],
      ['Reporting accidents and near misses', 'How to file a report and why near misses matter as much as accidents.'],
      ['Mental health and wellbeing at work', 'Recognising stress early, support available and how to start a supportive conversation.'],
    ],
  },
  {
    key: 'feedback', title: 'Giving and Receiving Feedback', category: 'Leadership', owner: 0,
    description: 'A practical workshop on feedback that people can act on: the SBI model, hard conversations and handling feedback gracefully.',
    createdDays: 95, publishedDays: 85, target: 22, mix: [0.4, 0.28],
    ops: [{ type: 'move', from: 4, to: 2, days: 30 }],
    lessons: [
      ['Why feedback matters', 'The link between regular feedback, trust and team performance.'],
      ['The SBI model: situation, behaviour, impact', 'A three-part structure that keeps feedback specific and free of judgement.'],
      ['Giving feedback that lands', 'Timing, tone and the difference between feedback and advice.'],
      ['Receiving feedback without defensiveness', 'Listening first, asking questions and deciding what to do with what you heard.'],
      ['Running a feedback conversation', 'Preparing, opening, agreeing next steps and following up.'],
    ],
  },
  {
    key: 'remote', title: 'Leading Remote Teams', category: 'Leadership', owner: 0,
    description: 'For managers of distributed teams: expectations, asynchronous communication, one-to-ones and spotting burnout from a distance.',
    createdDays: 70, publishedDays: 60, target: 14, mix: [0.3, 0.3],
    lessons: [
      ['Setting expectations remotely', 'Writing down what good looks like so nobody has to guess.'],
      ['Async communication that works', 'When to write, when to talk and how to make a message easy to answer.'],
      ['Running effective one-to-ones', 'A simple agenda and questions that surface problems early.'],
      ['Building trust across time zones', 'Small rituals that make colleagues in different places feel like one team.'],
      ['Spotting burnout early', 'Signals that are easy to miss on video, and how to respond.'],
      ['Remote team rituals', 'Stand-ups, demos and social time that people actually enjoy.'],
    ],
  },
  {
    key: 'support', title: 'Customer Support Foundations', category: 'Customer Support', owner: 2,
    description: 'The skills every support agent needs: understanding the problem, writing clear replies, de-escalating and closing the loop.',
    createdDays: 115, publishedDays: 100, target: 24, mix: [0.42, 0.28],
    ops: [{ type: 'remove', index: 2, days: 55 }],
    lessons: [
      ['The support mindset', 'Empathy, ownership and why a fast first reply matters more than a perfect one.'],
      ['Understanding the customer\'s problem', 'Questions that get to the real issue in one or two messages.'],
      ['Old ticketing tool tour (retired)', 'A walkthrough of the previous ticketing system, now replaced.'],
      ['Writing clear replies', 'Structure, tone and templates that sound human.'],
      ['De-escalating angry customers', 'Calm phrases, what to avoid and when to hand over to a lead.'],
      ['Escalation paths and SLAs', 'Who owns which tier and the response times we promise.'],
      ['Closing the loop and documenting', 'Confirming resolution and recording the fix so the next agent benefits.'],
    ],
  },
  {
    key: 'git', title: 'Git & Code Review Workshop', category: 'Engineering', owner: 1,
    description: 'A hands-on workshop for engineers: branching, commit messages, pull requests, kind code review and release tagging.',
    createdDays: 80, publishedDays: 70, target: 18, mix: [0.35, 0.3],
    lessonEdits: [[1, 33]],
    lessons: [
      ['Branching strategy', 'Short-lived branches, naming conventions and when to rebase or merge.'],
      ['Writing good commit messages', 'A subject line that explains the change and a body that explains the why.'],
      ['Opening a pull request', 'Small diffs, clear descriptions and screenshots that save the reviewer time.'],
      ['Reviewing code with empathy', 'Comment on the code, not the person, and separate must-fix from nice-to-have.'],
      ['Resolving merge conflicts', 'Reading conflict markers calmly and testing before you push.'],
      ['Release tagging and changelogs', 'Semantic versions and a changelog people will actually read.'],
    ],
  },
  {
    key: 'meetings', title: 'Effective Meetings Workshop', category: 'Productivity', owner: 0,
    description: 'Fewer, shorter, better meetings: decide if you need one, write the agenda, facilitate and follow up.',
    createdDays: 120, publishedDays: 110, archivedDays: 62, restoredDays: 55, target: 20, mix: [0.55, 0.2],
    archiveNote: 'Archiving this course while we rework the exercises. It will be back shortly.',
    restoreNote: 'Restored with refreshed exercises. Welcome back!',
    lessons: [
      ['Do you need a meeting at all?', 'A quick test for when a message, a document or a call is a better choice.'],
      ['Agendas and pre-reads', 'Send the agenda early and say what decision you need.'],
      ['Facilitating and timekeeping', 'Keeping to time, hearing every voice and parking tangents.'],
      ['Notes, decisions and follow-ups', 'Capture owners and dates so meetings lead to action.'],
    ],
  },
  {
    key: 'sheets', title: 'Spreadsheet Skills for Analysts', category: 'Productivity', owner: 2,
    description: 'Lookup functions, pivot tables and charts that tell a story. Built around real finance and operations examples.',
    createdDays: 35, publishedDays: 25, target: 10, mix: [0.2, 0.4],
    edit: { days: 10 },
    lessons: [
      ['Structuring clean data', 'One header row, one fact per cell and no merged cells.'],
      ['Lookup functions: XLOOKUP and INDEX/MATCH', 'Joining two tables without copy and paste.'],
      ['Pivot tables in practice', 'Summarise thousands of rows in a minute and refresh when data changes.'],
      ['Charts that tell a story', 'Choose the right chart and remove everything that does not help the reader.'],
      ['Checking your work', 'Sanity checks, totals that must match and how to trace an error.'],
    ],
  },
  {
    key: 'incident', title: 'Incident Response Playbook', category: 'Security', owner: 1,
    description: 'What to do in the first fifteen minutes of a security or availability incident, who to tell and how to learn from it afterwards.',
    createdDays: 8, publishedDays: 4, target: 3, mix: [0.1, 0.3],
    lessons: [
      ['What counts as an incident', 'Severity levels and examples for each, so you can call it early.'],
      ['The first fifteen minutes', 'Stabilise, assign a lead and start a written timeline.'],
      ['Communicating during an incident', 'Internal updates, customer messages and who may speak for the company.'],
      ['Blameless post-incident review', 'Finding causes in systems and processes rather than in people.'],
    ],
  },
  {
    key: 'remotepolicy', title: 'Remote Work Policy 2025 (Retired)', category: 'Compliance', owner: 0,
    description: 'The 2025 remote work policy: eligibility, equipment, core hours and working from abroad. Replaced by the 2026 policy.',
    createdDays: 230, publishedDays: 210, archivedDays: 40, target: 16, mix: [0.55, 0.1],
    archiveNote: 'Archived: the 2025 remote work policy has been replaced. Your completion record is kept.',
    lessons: [
      ['Eligibility for remote work', 'Which roles can work remotely and how to agree an arrangement.'],
      ['Equipment and home office allowance', 'What the company provides and how to claim the allowance.'],
      ['Core hours and availability', 'When you are expected to be reachable, and how to flag exceptions.'],
      ['Working from abroad', 'Tax, visa and security rules for working outside your home country.'],
    ],
  },
  {
    key: 'crm', title: 'Legacy CRM Training', category: 'Customer Support', owner: 2, archivedBy: 1,
    description: 'Training for the legacy CRM that was decommissioned last quarter. Kept for reference only.',
    createdDays: 210, publishedDays: 190, archivedDays: 75, target: 10, mix: [0.5, 0.15],
    archiveNote: 'The legacy CRM has been decommissioned, so this course is archived. Enrolment history is preserved.',
    lessons: [
      ['Navigating the old CRM', 'Menus, search and saved views in the legacy interface.'],
      ['Creating and updating accounts', 'Required fields and duplicate checks.'],
      ['Logging calls and notes', 'A consistent note format that colleagues can scan quickly.'],
      ['Reports and exports', 'Running the standard reports and exporting to a spreadsheet.'],
    ],
  },
  {
    key: 'negotiation', title: 'Advanced Negotiation Skills', category: 'Leadership', owner: 0,
    description: 'Draft course: preparing a position, anchoring, making concessions and closing well. Ready to publish.',
    createdDays: 6,
    lessons: [
      ['Preparing your position', 'Know your goal, your walk-away point and theirs.'],
      ['Anchoring and concessions', 'Opening offers, trading rather than giving and keeping momentum.'],
      ['Closing and following up', 'Confirming what was agreed in writing the same day.'],
    ],
  },
  {
    key: 'cloudcost', title: 'Cloud Cost Awareness', category: 'Engineering', owner: 1,
    description: 'Draft course on where cloud spend comes from and how engineers can reduce it. Only one lesson written so far.',
    createdDays: 3,
    lessons: [['Where cloud costs come from', 'Compute, storage, network egress and the line items that surprise people.']],
  },
  {
    key: 'managers', title: 'Onboarding for Managers (Work in Progress)', category: 'Onboarding', owner: 0,
    description: 'Draft with no lessons yet. Trying to publish it is refused, because a course needs at least one lesson.',
    createdDays: 9,
    lessons: [],
  },
];

const LEARNER_COMMENTS = [
  'Really clear explanation, thanks!',
  'Is there a printable summary of this lesson?',
  'Could we get one more worked example here?',
  'The pacing is good. I finished this over lunch.',
  'Does this apply to contractors as well as employees?',
  'The link in this lesson did not open for me on mobile.',
  'Great refresher. I had forgotten half of this.',
  'Can someone confirm whether this is mandatory for my team?',
  'Helpful, but the examples feel a bit US-centric.',
  'I would love a follow-up course going deeper on this topic.',
  'Is the content up to date? I thought the process changed recently.',
  'Finished all the lessons. Where do I find my completion record?',
  'Small typo in the second paragraph, in case anyone wants to fix it.',
  'Thanks, this cleared up a question I had from last week.',
  'Is it fine to complete the lessons out of order?',
  'The checklist at the end was the most useful part for me.',
  'Could we have a short quiz at the end to check understanding?',
  'Our team went through this together and it started a good discussion.',
  'How long should this take in total? I want to block time in my calendar.',
  'Audio would help; I take things in better when I can listen on my commute.',
];
const INSTRUCTOR_REPLIES = [
  'Thanks for the question! Yes, this applies to everyone, including contractors.',
  'Good catch, I have noted this and will update the lesson.',
  'Lessons can be completed in any order, so go at your own pace.',
  'Your progress is recorded automatically; you can see it on your My courses page.',
  'Appreciate the feedback. A follow-up course is on our list.',
  'Thanks for flagging the link. It works on desktop and I am checking mobile.',
  'Allow roughly 45 minutes in total, split however suits you.',
  'Please raise this with your manager as well; they can confirm for your team.',
];
const ANNOUNCEMENTS = [
  'Reminder: please finish this course by the end of the quarter.',
  'We refreshed the examples in a couple of lessons based on your feedback.',
  'New to this course? Start with lesson 1 and use this thread for questions.',
  'Office hours for this topic are on Thursdays at 15:00 in the main meeting room.',
  'Thank you to everyone who has finished so far. Your comments are shaping the next version.',
  'If you are stuck on a lesson, post it here and an instructor will reply within a working day.',
];

// ---------------------------------------------------------------- state ----

const users = [];
const instructors = [];
const learners = [];
const courses = [];
const courseByKey = new Map();
const enrollments = [];
const progressRows = [];
const activity = [];
const dismissals = [];
const enrolledSet = new Set();
const enrolledCount = new Map();
let CAT = new Map(); // category name -> id, filled after categories are inserted

// ----------------------------------------------------------------- users ----

function makeUser({ email, name, role, active = true, createdAt, pool = false, newHire = false }) {
  const user = { id: uid('user', email), email, name, role, active, createdAt, pool, newHire };
  users.push(user);
  (role === 'instructor' ? instructors : learners).push(user);
  return user;
}

function createUsers() {
  INSTRUCTOR_SPECS.forEach((spec, i) =>
    makeUser({ ...spec, role: 'instructor', createdAt: ago(400 - i * 20) }),
  );

  const demo = makeUser({ email: `learner@${DOMAIN}`, name: 'Demo Learner', role: 'learner', createdAt: ago(160) });
  const jordan = makeUser({ email: `learner2@${DOMAIN}`, name: 'Jordan Lee', role: 'learner', createdAt: ago(150) });
  const former = makeUser({ email: `former.employee@${DOMAIN}`, name: 'Casey Former', role: 'learner', active: false, createdAt: ago(170) });

  const generic = [];
  for (const [first, last] of shuffle(FIRST_NAMES.flatMap((f) => LAST_NAMES.map((l) => [f, l])))) {
    if (generic.length === 61) break;
    generic.push([first, last]);
  }
  generic.forEach(([first, last], i) => {
    const newHire = i < 14; // the onboarding cohort
    makeUser({
      email: `${first}.${last}@${DOMAIN}`.toLowerCase(),
      name: `${first} ${last}`,
      role: 'learner',
      createdAt: newHire ? ago(rand(23, 25)) : ago(rand(36, 175)),
      pool: true,
      newHire,
    });
  });
  return { demo, jordan, former };
}

// --------------------------------------------------------------- courses ----

function log(course, type, at, actor, details = {}, body = null) {
  assert(at <= NOW, `activity in the future: ${type} on ${course.key}`);
  activity.push({ courseId: course.id, actorId: actor.id, type, body, details, at: Math.round(at) });
}

function buildCourse(spec) {
  const owner = instructors[spec.owner];
  const createdAt = ago(spec.createdDays);
  const publishedAt = spec.publishedDays != null ? ago(spec.publishedDays) : null;
  const archivedAt = spec.archivedDays != null ? ago(spec.archivedDays) : null;
  const restoredAt = spec.restoredDays != null ? ago(spec.restoredDays) : null;
  const status = !publishedAt ? 'draft' : archivedAt && !restoredAt ? 'archived' : 'published';
  const category_id = CAT.get(spec.category);
  assert(category_id, `unknown category ${spec.category}`);

  const course = {
    key: spec.key,
    id: uid('course', spec.key),
    title: spec.title,
    description: spec.description,
    categoryId: category_id,
    owner,
    status,
    createdAt,
    publishedAt,
    archivedAt: status === 'archived' ? archivedAt : null,
    updatedAt: createdAt,
    target: spec.target ?? 0,
    mix: spec.mix ?? [0, 0],
    windows: [],
    lessons: [],
    active: [],
    removed: [],
  };
  courses.push(course);
  courseByKey.set(course.key, course);

  // When the course accepts enrolments and progress (published periods only).
  if (status === 'published' && !archivedAt) course.windows = [[publishedAt, NOW]];
  if (status === 'published' && archivedAt) course.windows = [[publishedAt, archivedAt], [restoredAt, NOW]];
  if (status === 'archived') course.windows = [[publishedAt, archivedAt]];

  const bump = (t) => {
    course.updatedAt = Math.max(course.updatedAt, t);
  };

  log(course, 'course_created', createdAt, owner, { title: spec.originalTitle ?? spec.title, category_id });

  // Lessons are added one after another, in their original order.
  let t = createdAt;
  course.lessons = spec.lessons.map(([title, body], i) => {
    t += rand(2, 9) * HOUR;
    const lesson = {
      id: uid('lesson', `${spec.key}:${i}`),
      course,
      title,
      content: `# ${title}\n\n${body}\n\n_Estimated time: ${6 + ((i * 4) % 15)} minutes._`,
      position: i + 1,
      createdAt: Math.round(t),
      updatedAt: Math.round(t),
      removedAt: null,
    };
    log(course, 'lesson_added', lesson.createdAt, owner, { lesson_id: lesson.id, title, position: i + 1 });
    return lesson;
  });

  for (const [index, days] of spec.lessonEdits ?? []) {
    const lesson = course.lessons[index];
    const at = ago(days);
    log(course, 'lesson_edited', at, owner, { lesson_id: lesson.id, title: lesson.title });
    lesson.updatedAt = Math.max(lesson.updatedAt, at);
  }

  if (spec.edit) {
    const at = ago(spec.edit.days);
    log(course, 'course_edited', at, owner, {
      old_title: spec.originalTitle ?? spec.title,
      new_title: spec.title,
      old_category_id: category_id,
      new_category_id: category_id,
    });
    bump(at);
  }

  const publisher = instructors[spec.publishedBy ?? spec.owner];
  const archiver = instructors[spec.archivedBy ?? spec.owner];
  if (publishedAt) {
    log(course, 'course_published', publishedAt, publisher, { from_status: 'draft', to_status: 'published' });
    bump(publishedAt);
  }

  // Later lesson changes: removals and reorders, in time order.
  const order = [...course.lessons];
  const ops = [...(spec.ops ?? [])].map((o) => ({ ...o, at: ago(o.days) })).sort((a, b) => a.at - b.at);
  for (const op of ops) {
    assert(!publishedAt || op.at > publishedAt, `${spec.key}: lesson change before publish`);
    const before = [...order];
    if (op.type === 'remove') {
      const lesson = course.lessons[op.index];
      order.splice(order.indexOf(lesson), 1);
      lesson.removedAt = op.at;
      lesson.position = null;
      lesson.updatedAt = Math.max(lesson.updatedAt, op.at);
      log(course, 'lesson_removed', op.at, owner, { lesson_id: lesson.id, title: lesson.title });
    } else {
      const [moved] = order.splice(op.from - 1, 1);
      order.splice(op.to - 1, 0, moved);
    }
    // One lesson_reordered row for every lesson whose position really changed.
    for (const lesson of order) {
      const oldPos = before.indexOf(lesson) + 1;
      const newPos = order.indexOf(lesson) + 1;
      if (oldPos !== newPos) {
        log(course, 'lesson_reordered', op.at, owner, { lesson_id: lesson.id, old_position: oldPos, new_position: newPos });
        lesson.updatedAt = Math.max(lesson.updatedAt, op.at);
      }
    }
  }
  order.forEach((lesson, i) => {
    lesson.position = i + 1;
  });
  course.active = order;
  course.removed = course.lessons.filter((l) => l.removedAt);

  if (archivedAt) {
    log(course, 'course_archived', archivedAt, archiver, { from_status: 'published', to_status: 'archived' });
    bump(archivedAt);
    if (spec.archiveNote) log(course, 'comment', archivedAt + HOUR, owner, {}, spec.archiveNote);
  }
  if (restoredAt) {
    log(course, 'course_restored', restoredAt, owner, { from_status: 'archived', to_status: 'published' });
    bump(restoredAt);
    if (spec.restoreNote) log(course, 'comment', restoredAt + HOUR, owner, {}, spec.restoreNote);
  }
  if (publishedAt) {
    log(course, 'comment', publishedAt + 2 * HOUR, owner, {},
      `Welcome to "${course.title}"! Work through the lessons at your own pace and use this thread for questions.`);
  }
  return course;
}

const windowAt = (course, t) => course.windows.find(([s, e]) => t >= s && t <= e);

// ----------------------------------------------------------- enrollments ----

/*
 * Writes one enrollment and everything that follows from it. The status and the
 * timestamps are DERIVED from the lesson picks exactly as the triggers would
 * derive them, so seeded rows cannot disagree with the rules:
 *   no picks              -> not_started (last_progress_at = enrolled_at)
 *   some active lessons   -> in_progress  (started_at = first pick)
 *   every active lesson   -> completed    (completed_at = last pick)
 * Removed lessons may have picks (history), but never count toward completion.
 */
function commitEnrollment({ course, learner, enrolledAt, enrolledBy, picks, expect }) {
  const key = `${course.key}:${learner.email}`;
  assert(!enrolledSet.has(key), `duplicate enrollment ${key}`);
  enrolledAt = Math.round(enrolledAt);
  const sorted = [...picks].map((p) => ({ lesson: p.lesson, at: Math.round(p.at) })).sort((a, b) => a.at - b.at);

  const activeIds = new Set(course.active.map((l) => l.id));
  const doneActive = sorted.filter((p) => activeIds.has(p.lesson.id)).length;
  const status = sorted.length === 0 ? 'not_started' : doneActive === course.active.length ? 'completed' : 'in_progress';
  if (expect) assert(status === expect, `${key} expected ${expect}, derived ${status}`);

  const last = sorted.length ? sorted[sorted.length - 1].at : enrolledAt;
  assert(course.windows.some(([s, e]) => enrolledAt >= s && last <= e), `${key} falls outside the published window`);
  assert(enrolledAt >= learner.createdAt, `${key} enrolled before the account existed`);
  assert(last <= NOW, `${key} progress in the future`);
  if (sorted.length) assert(sorted[0].at >= enrolledAt, `${key} progress before enrolment`);
  if (status === 'completed') assert(activeIds.has(sorted[sorted.length - 1].lesson.id), `${key} last pick is a removed lesson`);

  const enrollment = {
    id: uid('enrollment', key),
    course,
    learner,
    enrolledBy,
    enrolledAt,
    status,
    startedAt: sorted.length ? sorted[0].at : null,
    completedAt: status === 'completed' ? last : null,
    lastProgressAt: last,
    picks: sorted,
  };
  enrollments.push(enrollment);
  enrolledSet.add(key);
  enrolledCount.set(course.key, (enrolledCount.get(course.key) ?? 0) + 1);
  for (const p of sorted) {
    progressRows.push({ enrollmentId: enrollment.id, lessonId: p.lesson.id, courseId: course.id, at: p.at });
  }
  log(course, 'learner_enrolled', enrolledAt, enrolledBy, { enrollment_id: enrollment.id, learner_id: learner.id });
  return enrollment;
}

const isEnrolled = (course, learner) => enrolledSet.has(`${course.key}:${learner.email}`);
const selfOrInstructor = (learner) => (chance(0.3) ? pick(instructors) : learner);

// n sorted timestamps in [start, last]; the final one is exactly `last`.
function planTimes(start, last, count) {
  if (count <= 1) return [Math.round(last)];
  const middle = Array.from({ length: count - 1 }, () => rand(start, last)).sort((a, b) => a - b);
  return [...middle, last].map(Math.round);
}

/*
 * Builds an enrollment backwards from the moment of its last progress (L): pick a
 * duration, place the enrolment before it, spread the lesson completions between.
 * kind = 'completed' | 'in_progress'. Returns null when the window is too short.
 */
function planAnchored(course, learner, { kind, L, k, enrolledAt, enrolledBy, D }) {
  L = Math.round(L);
  const win = windowAt(course, L);
  if (!win) return null;
  const lo = enrolledAt ?? Math.max(win[0], learner.createdAt + 2 * HOUR);
  if (L - lo < 3 * HOUR) return null;

  const n = course.active.length;
  const count = kind === 'completed' ? n : k;
  assert(kind === 'completed' || (k >= 1 && k <= n - 1), `${course.key}: bad k=${k} (n=${n})`);

  const dur =
    enrolledAt !== undefined
      ? L - enrolledAt
      : Math.min(L - lo, D ?? 0.4 * DAY + expo(kind === 'completed' ? 6 * DAY : 12 * DAY));
  const enrolled = L - dur;
  const lead = Math.min(rand(0.02, 2) * DAY, dur * 0.35);
  const times = planTimes(enrolled + lead, L, count);

  let seq = course.active.map((_, i) => i);
  if (kind === 'in_progress') {
    seq = chance(0.2) ? shuffle(seq).slice(0, count) : seq.slice(0, count);
  } else if (chance(0.15) && n > 2) {
    const i = randInt(0, n - 2);
    [seq[i], seq[i + 1]] = [seq[i + 1], seq[i]];
  }
  const picks = seq.map((li, j) => ({ lesson: course.active[li], at: times[j] }));

  // Some learners did a lesson that was later removed; that history is kept.
  for (const removed of course.removed) {
    const latest = Math.min(removed.removedAt, L) - HOUR;
    if (chance(0.55) && latest - (enrolled + HOUR) > HOUR) {
      picks.push({ lesson: removed, at: rand(enrolled + HOUR, latest) });
    }
  }

  return commitEnrollment({
    course, learner, enrolledAt: enrolled, enrolledBy: enrolledBy ?? learner, picks, expect: kind,
  });
}

const must = (value, what) => {
  assert(value, `could not place ${what}`);
  return value;
};

function freeLearner(course, L) {
  const found = shuffle(learners.filter((l) => l.pool && !isEnrolled(course, l) && l.createdAt < L - 6 * DAY))[0];
  return must(found, `a free learner for ${course.key}`);
}

// ------------------------------------------------------------- stories ----

function storyDemoLearners({ demo, jordan, former }) {
  const c = (key) => courseByKey.get(key);
  const go = (course, learner, opts, what) => must(planAnchored(course, learner, opts), what);

  // The main learner login: a complete picture across every state.
  go(c('welcome'), demo, { kind: 'completed', L: ago(41) }, 'demo/welcome');
  go(c('conduct'), demo, { kind: 'completed', L: ago(12), enrolledBy: instructors[0] }, 'demo/conduct');
  go(c('infosec'), demo, { kind: 'in_progress', k: 3, L: ago(1.5) }, 'demo/infosec');
  go(c('gdpr'), demo, { kind: 'in_progress', k: 2, L: ago(5) }, 'demo/gdpr');
  go(c('remotepolicy'), demo, { kind: 'completed', L: ago(95) }, 'demo/remotepolicy (archived, kept)');
  commitEnrollment({ course: c('feedback'), learner: demo, enrolledAt: ago(2), enrolledBy: demo, picks: [], expect: 'not_started' });

  // Second login: one course gone quiet (alerts), one dismissed.
  go(c('welcome'), jordan, { kind: 'completed', L: ago(50) }, 'jordan/welcome');
  go(c('conduct'), jordan, { kind: 'in_progress', k: 2, L: ago(19) }, 'jordan/conduct (active alert)');
  const hs = go(c('hs'), jordan, { kind: 'in_progress', k: 1, L: ago(24) }, 'jordan/hs');
  dismissAlert(hs);

  // Deactivated account: quiet, but must NOT appear in alerts.
  go(c('conduct'), former, { kind: 'completed', L: ago(100) }, 'former/conduct');
  go(c('welcome'), former, { kind: 'in_progress', k: 2, L: ago(60) }, 'former/welcome (quiet, inactive account)');
}

function dismissAlert(enrollment, at) {
  const quietFor = (NOW - enrollment.lastProgressAt) / DAY;
  assert(quietFor > 14, 'only a quiet enrollment can be dismissed');
  const when = at ?? enrollment.lastProgressAt + (14 + rand(0.1, Math.max(0.15, quietFor - 14 - 0.05))) * DAY;
  dismissals.push({ enrollment, by: pick(instructors), at: Math.round(when), marker: enrollment.lastProgressAt });
}

function storyAlerts() {
  const c = (key) => courseByKey.get(key);
  const quiet = (key, daysQuiet, k, mode) => {
    const course = c(key);
    const L = NOW - daysQuiet * DAY;
    const learner = freeLearner(course, L);
    const e = must(planAnchored(course, learner, { kind: 'in_progress', L, k, enrolledBy: selfOrInstructor(learner) }), `${key} alert`);
    if (mode === 'dismissed') dismissAlert(e);
  };

  // Active alerts (just over the line, up to six weeks quiet).
  quiet('infosec', 14.3, 3, 'active');
  quiet('gdpr', 16, 2, 'active');
  quiet('support', 21, 3, 'active');
  quiet('feedback', 33, 2, 'active');
  quiet('git', 47, 4, 'active');
  // Dismissed: hidden until the learner makes progress and goes quiet again.
  quiet('welcome', 15.2, 4, 'dismissed');
  quiet('infosec', 18, 2, 'dismissed');
  quiet('remote', 28, 2, 'dismissed');
  quiet('conduct', 40, 3, 'dismissed');
  quiet('support', 55, 2, 'dismissed');
  // Not yet an alert: under fourteen days.
  quiet('welcome', 13.1, 5, 'recent');
  quiet('infosec', 13.8, 2, 'recent');
  quiet('gdpr', 12, 1, 'recent');

  // Dismissed, then the learner came back and went quiet again: the alert REAPPEARS.
  for (const [key, daysQuiet, gapDays] of [['infosec', 15, 18], ['welcome', 20, 21]]) {
    const course = c(key);
    const L = NOW - daysQuiet * DAY;
    const mid = L - gapDays * DAY; // progress before the long silence
    const t1 = mid - rand(3, 6) * DAY;
    const enrolledAt = t1 - rand(0.5, 2) * DAY;
    const learner = must(shuffle(learners.filter((l) => l.pool && !isEnrolled(course, l) && l.createdAt < enrolledAt - HOUR))[0], 'reappear learner');
    const e = commitEnrollment({
      course, learner, enrolledAt, enrolledBy: learner, expect: 'in_progress',
      picks: [
        { lesson: course.active[0], at: t1 },
        { lesson: course.active[1], at: mid },
        { lesson: course.active[2], at: L },
      ],
    });
    dismissals.push({
      enrollment: e, by: pick(instructors), marker: Math.round(mid),
      at: Math.round(mid + (14 + rand(0.3, 2)) * DAY), // dismissed during the first silence
    });
  }

  // Quiet but frozen: archived courses never alert.
  for (const [key, L, k] of [['remotepolicy', ago(60), 2], ['remotepolicy', ago(50), 3], ['crm', ago(100), 1]]) {
    const course = c(key);
    const learner = freeLearner(course, L);
    must(planAnchored(course, learner, { kind: 'in_progress', L, k }), `${key} frozen`);
  }
}

// A group enrolled in the same instant by an instructor: what a bulk enrol writes.
function storyCohort() {
  const hires = learners.filter((l) => l.newHire);
  const T0 = ago(22);
  const nCourse = (key) => courseByKey.get(key).active.length;
  const members = shuffle(hires);

  const run = (key, enrolledAt, shape) => {
    const course = courseByKey.get(key);
    members.forEach((learner, i) => {
      const common = { enrolledAt, enrolledBy: instructors[0] };
      if (i < shape.completed) {
        const L = Math.min(NOW - 2 * HOUR, enrolledAt + rand(1.5, 15) * DAY);
        must(planAnchored(course, learner, { ...common, kind: 'completed', L }), `cohort ${key} completed`);
      } else if (i < shape.completed + shape.inProgress) {
        const L = rand(Math.max(enrolledAt + DAY, NOW - 12 * DAY), NOW - 12 * HOUR);
        must(planAnchored(course, learner, { ...common, kind: 'in_progress', k: randInt(1, nCourse(key) - 1), L }), `cohort ${key} in progress`);
      } else {
        commitEnrollment({ course, learner, enrolledAt, enrolledBy: instructors[0], picks: [], expect: 'not_started' });
      }
    });
  };
  run('welcome', T0, { completed: 7, inProgress: 5 }); // 2 not started
  run('conduct', T0 + 3 * MIN, { completed: 4, inProgress: 6 }); // 4 not started
}

// ------------------------------------------------------- generated rows ----

function pickWindow(course, learner) {
  const options = course.windows
    .map(([s, e]) => [Math.max(s, learner.createdAt + 2 * HOUR), e])
    .filter(([s, e]) => e - s >= 2 * DAY);
  if (!options.length) return null;
  return weightedPick(options, ([s, e]) => e - s);
}

function bulkEnrol(course, learner, [lo, hi]) {
  const [pCompleted, pInProgress] = course.mix;
  const r = random();
  const enrolledBy = selfOrInstructor(learner);
  const n = course.active.length;

  // Completed: always before the 8-week window; the recent weeks are filled in later
  // so the weekly chart has a controlled shape.
  const hiCompleted = Math.min(hi, WEEK0_START - HOUR);
  if (r < pCompleted && hiCompleted - lo > 1.5 * DAY) {
    const L = lo + (hiCompleted - lo) * (0.15 + 0.85 * random());
    if (planAnchored(course, learner, { kind: 'completed', L, enrolledBy })) return;
  }

  // In progress: recent activity (under 14 days), so it is NOT an alert.
  if (r < pCompleted + pInProgress && n >= 2) {
    const live = hi >= NOW - HOUR;
    const from = live ? Math.max(lo + 6 * HOUR, NOW - 13 * DAY) : lo + 6 * HOUR;
    const to = live ? NOW - 20 * MIN : hi - 6 * HOUR;
    if (to - from > HOUR) {
      const L = rand(from, to);
      if (planAnchored(course, learner, { kind: 'in_progress', L, k: randInt(1, n - 1), enrolledBy })) return;
    }
  }

  const enrolledAt = lo + (hi - lo) * (1 - random() ** 1.8) - HOUR; // leans recent
  commitEnrollment({ course, learner, enrolledAt: Math.max(lo, enrolledAt), enrolledBy, picks: [], expect: 'not_started' });
}

function generateBulk() {
  const open = courses.filter((c) => c.windows.length);
  for (const course of open) {
    for (const learner of shuffle(learners.filter((l) => l.pool))) {
      if ((enrolledCount.get(course.key) ?? 0) >= course.target) break;
      if (isEnrolled(course, learner)) continue;
      const win = pickWindow(course, learner);
      if (win) bulkEnrol(course, learner, win);
    }
  }
}

function randomTimeInWeek(weekStart, maxT) {
  for (let i = 0; i < 40; i += 1) {
    const day = weightedIndex([1, 1, 1, 1, 1, 0.2, 0.1]); // weekdays far busier
    const t = weekStart + day * DAY + (8 + random() * 10) * HOUR;
    if (t <= maxT) return Math.round(t);
  }
  return Math.round(rand(weekStart, Math.max(weekStart + HOUR, maxT)));
}

function placeCompletion(C) {
  const pool = learners.filter((l) => l.pool);
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const candidates = courses.filter((c) => windowAt(c, C));
    const course = weightedPick(candidates, (c) => Math.max(1, c.target));
    const learner = pick(pool);
    if (isEnrolled(course, learner)) continue;
    const done = planAnchored(course, learner, { kind: 'completed', L: C, enrolledBy: selfOrInstructor(learner) });
    if (done) return done;
  }
  throw new Error('Seed bug: could not place a completion');
}

// Controlled completions for the last 8 weeks: a rising trend, never an empty week.
function topUpCompletions() {
  [6, 20, 45].forEach((minutes) => placeCompletion(NOW - minutes * MIN)); // today, always
  const elapsed = (NOW - THIS_WEEK) / WEEK;
  const targets = [5, 7, 6, 9, 8, 11, 10, Math.max(4, Math.round(12 * elapsed))];
  WEEKS.forEach((start, i) => {
    const end = start + WEEK;
    const have = enrollments.filter((e) => e.completedAt !== null && e.completedAt >= start && e.completedAt < end).length;
    for (let n = have; n < targets[i]; n += 1) placeCompletion(randomTimeInWeek(start, Math.min(end - 1, NOW - 5 * MIN)));
  });
}

// ------------------------------------------------------------- comments ----

function generateComments() {
  for (const e of enrollments) {
    const p = e.status === 'completed' ? 0.17 : e.status === 'in_progress' ? 0.11 : 0.015;
    if (!chance(p)) continue;
    const win = e.course.windows.find(([s, end]) => e.enrolledAt >= s && e.enrolledAt <= end);
    const maxT = Math.min(win[1], NOW - 10 * MIN, e.lastProgressAt + 6 * DAY);
    const minT = e.enrolledAt + HOUR;
    if (maxT - minT < HOUR) continue;

    const at = rand(minT, maxT);
    const lesson = pick(e.course.active);
    const text = pick(LEARNER_COMMENTS);
    log(e.course, 'comment', at, e.learner, {}, chance(0.5) ? `Re: "${lesson.title}". ${text}` : text);

    if (chance(0.55)) {
      const replyAt = at + rand(1, 30) * HOUR;
      if (replyAt <= Math.min(win[1], NOW - 5 * MIN)) {
        log(e.course, 'comment', replyAt, chance(0.7) ? e.course.owner : pick(instructors), {}, pick(INSTRUCTOR_REPLIES));
      }
    }
  }
  for (const course of courses.filter((c) => c.windows.length)) {
    if (!chance(0.6)) continue;
    const [start, end] = course.windows[course.windows.length - 1];
    const from = Math.max(start, course.publishedAt) + DAY;
    const to = Math.min(end, NOW - HOUR);
    if (to > from) log(course, 'comment', rand(from, to), course.owner, {}, pick(ANNOUNCEMENTS));
  }
}

// ------------------------------------------------------------ DB writes ----

async function insertMany(client, table, cols, rows) {
  const CHUNK = 1000;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const arrays = cols.map((c) =>
      chunk.map((row) => {
        const v = c.get(row);
        if (v === null || v === undefined) return null;
        if (c.type === 'timestamptz') return new Date(v).toISOString();
        if (c.type === 'jsonb') return JSON.stringify(v);
        return v;
      }),
    );
    const unnestArgs = cols.map((c, ix) => `$${ix + 1}::${c.type === 'jsonb' ? 'text' : c.type}[]`).join(', ');
    const aliases = cols.map((_, ix) => `c${ix}`).join(', ');
    const select = cols.map((c, ix) => (c.type === 'jsonb' ? `c${ix}::jsonb` : `c${ix}`)).join(', ');
    await client.query(
      `INSERT INTO ${table} (${cols.map((c) => c.name).join(', ')})
       SELECT ${select} FROM unnest(${unnestArgs}) WITH ORDINALITY AS t(${aliases}, ord)
       ORDER BY ord`,
      arrays,
    );
  }
}

const col = (name, type, get) => ({ name, type, get });

async function writeAll(client, hashes) {
  await insertMany(client, 'users', [
    col('id', 'uuid', (u) => u.id),
    col('email', 'citext', (u) => u.email),
    col('password_hash', 'text', (u) => (u.role === 'instructor' ? hashes.instructor : hashes.learner)),
    col('name', 'text', (u) => u.name),
    col('role', 'user_role', (u) => u.role),
    col('is_active', 'boolean', (u) => u.active),
    col('created_at', 'timestamptz', (u) => u.createdAt),
  ], users);

  await insertMany(client, 'courses', [
    col('id', 'uuid', (c) => c.id),
    col('title', 'text', (c) => c.title),
    col('description', 'text', (c) => c.description),
    col('category_id', 'smallint', (c) => c.categoryId),
    col('instructor_id', 'uuid', (c) => c.owner.id),
    col('status', 'course_status', (c) => c.status),
    col('created_at', 'timestamptz', (c) => c.createdAt),
    col('updated_at', 'timestamptz', (c) => c.updatedAt),
    col('published_at', 'timestamptz', (c) => c.publishedAt),
    col('archived_at', 'timestamptz', (c) => c.archivedAt),
  ], courses);

  await insertMany(client, 'lessons', [
    col('id', 'uuid', (l) => l.id),
    col('course_id', 'uuid', (l) => l.course.id),
    col('title', 'text', (l) => l.title),
    col('content', 'text', (l) => l.content),
    col('position', 'integer', (l) => l.position),
    col('created_at', 'timestamptz', (l) => l.createdAt),
    col('updated_at', 'timestamptz', (l) => l.updatedAt),
    col('removed_at', 'timestamptz', (l) => l.removedAt),
  ], courses.flatMap((c) => c.lessons));

  await insertMany(client, 'enrollments', [
    col('id', 'uuid', (e) => e.id),
    col('course_id', 'uuid', (e) => e.course.id),
    col('learner_id', 'uuid', (e) => e.learner.id),
    col('enrolled_by', 'uuid', (e) => e.enrolledBy.id),
    col('enrolled_at', 'timestamptz', (e) => e.enrolledAt),
    col('status', 'progress_status', (e) => e.status),
    col('started_at', 'timestamptz', (e) => e.startedAt),
    col('completed_at', 'timestamptz', (e) => e.completedAt),
    col('last_progress_at', 'timestamptz', (e) => e.lastProgressAt),
  ], enrollments);

  await insertMany(client, 'lesson_progress', [
    col('enrollment_id', 'uuid', (p) => p.enrollmentId),
    col('lesson_id', 'uuid', (p) => p.lessonId),
    col('course_id', 'uuid', (p) => p.courseId),
    col('completed_at', 'timestamptz', (p) => p.at),
  ], progressRows);

  // Oldest first, so the identity ids run in time order (newest = highest id).
  const ordered = [...activity].sort((a, b) => a.at - b.at);
  await insertMany(client, 'course_activity', [
    col('course_id', 'uuid', (a) => a.courseId),
    col('actor_id', 'uuid', (a) => a.actorId),
    col('type', 'activity_type', (a) => a.type),
    col('body', 'text', (a) => a.body),
    col('details', 'jsonb', (a) => a.details),
    col('created_at', 'timestamptz', (a) => a.at),
  ], ordered);

  await insertMany(client, 'alert_dismissals', [
    col('enrollment_id', 'uuid', (d) => d.enrollment.id),
    col('dismissed_by', 'uuid', (d) => d.by.id),
    col('dismissed_at', 'timestamptz', (d) => d.at),
    col('progress_marker', 'timestamptz', (d) => d.marker),
  ], dismissals);
}

// --------------------------------------------------------------- checks ----

const INVARIANTS_SQL = `
  SELECT
    (SELECT count(*)::int FROM enrollments e WHERE e.status = 'completed' AND EXISTS (
       SELECT 1 FROM lessons l WHERE l.course_id = e.course_id AND l.removed_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM lesson_progress p WHERE p.enrollment_id = e.id AND p.lesson_id = l.id))) AS completed_missing_lessons,
    (SELECT count(*)::int FROM enrollments e WHERE e.status = 'in_progress' AND NOT EXISTS (
       SELECT 1 FROM lessons l WHERE l.course_id = e.course_id AND l.removed_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM lesson_progress p WHERE p.enrollment_id = e.id AND p.lesson_id = l.id))) AS in_progress_but_finished,
    (SELECT count(*)::int FROM enrollments e WHERE e.status = 'not_started'
       AND EXISTS (SELECT 1 FROM lesson_progress p WHERE p.enrollment_id = e.id)) AS not_started_with_progress,
    (SELECT count(*)::int FROM enrollments e WHERE e.status <> 'not_started' AND (
       e.started_at IS DISTINCT FROM (SELECT min(completed_at) FROM lesson_progress p WHERE p.enrollment_id = e.id)
       OR e.last_progress_at IS DISTINCT FROM (SELECT max(completed_at) FROM lesson_progress p WHERE p.enrollment_id = e.id))) AS timestamp_mismatch,
    (SELECT count(*)::int FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.enrolled_at < c.published_at) AS enrolled_before_publish,
    (SELECT count(*)::int FROM (SELECT 1 FROM lessons WHERE removed_at IS NULL GROUP BY course_id
       HAVING min(position) <> 1 OR max(position) <> count(*)) x) AS lesson_position_gaps,
    (SELECT count(*)::int FROM courses c WHERE c.status = 'published'
       AND NOT EXISTS (SELECT 1 FROM lessons l WHERE l.course_id = c.id AND l.removed_at IS NULL)) AS published_without_lessons`;

async function expectError(client, label, sql, params, code) {
  await client.query('SAVEPOINT chk');
  try {
    await client.query(sql, params);
    await client.query('ROLLBACK TO SAVEPOINT chk');
    return { label, ok: false, note: 'no error was raised' };
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT chk');
    return { label, ok: err.code === code, note: `${err.code}: ${err.message}` };
  }
}

// Proves the triggers are live again, using real seeded rows. Always rolled back.
async function guardSelfCheck(client) {
  const out = [];
  await client.query('BEGIN');
  try {
    const instructor = instructors[0];
    const emptyDraft = courseByKey.get('managers');
    await client.query("SELECT set_config('app.actor_id', $1, true)", [instructor.id]);

    out.push(await expectError(client, 'activity log refuses UPDATE',
      'UPDATE course_activity SET body = $1 WHERE id = (SELECT min(id) FROM course_activity)', ['edited'], '42501'));
    out.push(await expectError(client, 'activity log refuses DELETE',
      'DELETE FROM course_activity WHERE id = (SELECT min(id) FROM course_activity)', [], '42501'));
    out.push(await expectError(client, 'empty draft cannot be published',
      "UPDATE courses SET status = 'published' WHERE id = $1", [emptyDraft.id], '23514'));
    out.push(await expectError(client, 'lessons cannot be hard-deleted',
      'DELETE FROM lessons WHERE id = (SELECT id FROM lessons LIMIT 1)', [], '23514'));
    out.push(await expectError(client, 'progress rows are immutable',
      'DELETE FROM lesson_progress WHERE enrollment_id = (SELECT enrollment_id FROM lesson_progress LIMIT 1)', [], '42501'));

    // A normal learner action works end to end through the real triggers.
    const { rows } = await client.query(
      `SELECT c.id AS course_id, u.id AS learner_id
       FROM courses c CROSS JOIN users u
       WHERE c.status = 'published' AND u.role = 'learner' AND u.is_active
         AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = c.id AND e.learner_id = u.id)
       LIMIT 1`,
    );
    if (rows[0]) {
      await client.query('SAVEPOINT live');
      try {
        await client.query("SELECT set_config('app.actor_id', $1, true)", [rows[0].learner_id]);
        const enr = await client.query(
          'INSERT INTO enrollments (course_id, learner_id, enrolled_by) VALUES ($1, $2, $2) RETURNING id',
          [rows[0].course_id, rows[0].learner_id],
        );
        const lesson = await client.query(
          'SELECT id FROM lessons WHERE course_id = $1 AND removed_at IS NULL ORDER BY position LIMIT 1',
          [rows[0].course_id],
        );
        await client.query('INSERT INTO lesson_progress (enrollment_id, lesson_id, course_id) VALUES ($1, $2, $3)',
          [enr.rows[0].id, lesson.rows[0].id, rows[0].course_id]);
        const status = (await client.query('SELECT status FROM enrollments WHERE id = $1', [enr.rows[0].id])).rows[0].status;
        out.push({ label: 'enrol + first lesson moves Not Started -> In Progress', ok: status === 'in_progress', note: `status = ${status}` });
      } catch (err) {
        out.push({ label: 'enrol + first lesson through live triggers', ok: false, note: err.message });
      }
      await client.query('ROLLBACK TO SAVEPOINT live');
    }
  } finally {
    await client.query('ROLLBACK');
  }
  return out;
}

// ------------------------------------------------------------------ main ----

const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);

async function main() {
  if (!DATABASE_URL) {
    throw new Error('Set DATABASE_URL (your Supabase Postgres connection string) in .env or the environment.');
  }
  let host = 'database';
  try {
    host = new URL(DATABASE_URL).host;
  } catch {
    /* an unusual URL; the driver will report any real problem */
  }
  const local = /(^|@)(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(DATABASE_URL) || process.env.PGSSLMODE === 'disable';
  const client = new Client({
    connectionString: DATABASE_URL,
    ssl: local ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 20_000,
  });

  console.log(`Connecting to ${host} ...`);
  await client.connect();

  try {
    if (SCHEMA_FILE) {
      console.log(`Applying schema from ${SCHEMA_FILE} ...`);
      await client.query(await readFile(SCHEMA_FILE, 'utf8'));
    }

    const present = await client.query(
      "SELECT to_regclass('public.users') AS users, to_regclass('public.course_activity') AS activity, to_regclass('public.inactivity_alerts') AS alerts",
    );
    if (!present.rows[0].users || !present.rows[0].activity || !present.rows[0].alerts) {
      throw new Error('The schema is not in this database. Run it first (psql -f db/schema.sql) or pass --schema=path/to/schema.sql.');
    }
    const existing = (await client.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    if (existing > 0 && !RESET) {
      throw new Error(`The database already has ${existing} users. Run again with --reset to wipe everything and reseed.`);
    }

    console.log('Hashing demo passwords (bcrypt, cost 12) ...');
    const hashes = {
      instructor: await bcrypt.hash(INSTRUCTOR_PASSWORD, 12),
      learner: await bcrypt.hash(LEARNER_PASSWORD, 12),
    };

    await client.query('BEGIN');
    try {
      for (const t of TRIGGER_TABLES) await client.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    } catch (err) {
      if (err.code === '42501') {
        throw new Error('Cannot disable triggers: connect as the role that owns the tables (on Supabase, the "postgres" user).');
      }
      throw err;
    }

    if (RESET) {
      console.log('Wiping existing data (--reset) ...');
      await client.query(
        'TRUNCATE alert_dismissals, lesson_progress, course_activity, enrollments, lessons, courses, categories, users RESTART IDENTITY',
      );
    }

    const cats = await client.query(
      'INSERT INTO categories (name) SELECT unnest($1::citext[]) RETURNING id, name::text AS name',
      [CATEGORY_NAMES],
    );
    CAT = new Map(cats.rows.map((r) => [r.name, r.id]));

    console.log('Generating data ...');
    const people = createUsers();
    COURSES.forEach(buildCourse);
    storyDemoLearners(people);
    storyCohort();
    storyAlerts();
    generateBulk();
    topUpCompletions();
    generateComments();

    console.log('Writing to the database ...');
    await writeAll(client, hashes);
    for (const t of TRIGGER_TABLES) await client.query(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    await client.query('COMMIT');

    await report(client, people);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

async function report(client, { demo }) {
  const one = async (sql) => (await client.query(sql)).rows[0];
  const many = async (sql) => (await client.query(sql)).rows;

  const counts = await one(`SELECT
    (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM categories) AS categories,
    (SELECT count(*)::int FROM courses) AS courses, (SELECT count(*)::int FROM lessons) AS lessons,
    (SELECT count(*)::int FROM enrollments) AS enrollments, (SELECT count(*)::int FROM lesson_progress) AS lesson_progress,
    (SELECT count(*)::int FROM course_activity) AS activity_rows, (SELECT count(*)::int FROM alert_dismissals) AS dismissals`);
  const byStatus = await many('SELECT status, count(*)::int AS n FROM courses GROUP BY status ORDER BY status');
  const byState = await many('SELECT status, count(*)::int AS n FROM enrollments GROUP BY status ORDER BY status');
  const invariants = await one(INVARIANTS_SQL);
  const alerts = await one(`SELECT
    (SELECT count(*)::int FROM inactivity_alerts a JOIN users u ON u.id = a.learner_id AND u.is_active) AS active_alerts,
    (SELECT count(*)::int FROM alert_dismissals d JOIN enrollments e ON e.id = d.enrollment_id AND e.last_progress_at = d.progress_marker) AS hiding_an_alert,
    (SELECT count(*)::int FROM alert_dismissals d JOIN enrollments e ON e.id = d.enrollment_id AND e.last_progress_at <> d.progress_marker) AS superseded_by_new_progress`);
  const headline = await one(`SELECT
    (SELECT count(*)::int FROM users WHERE role = 'learner' AND is_active) AS total_learners,
    (SELECT count(*)::int FROM courses WHERE status = 'published') AS published_courses,
    (SELECT count(*)::int FROM enrollments WHERE status = 'completed'
       AND completed_at >= (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) AS completions_this_month,
    (SELECT count(DISTINCT learner_id)::int FROM enrollments WHERE status = 'in_progress') AS learners_in_progress`);
  const weekly = await many(`
    WITH weeks AS (
      SELECT gs AS ws, (gs AT TIME ZONE 'UTC') AS a, ((gs + interval '1 week') AT TIME ZONE 'UTC') AS b
      FROM generate_series(date_trunc('week', now() AT TIME ZONE 'UTC') - interval '7 weeks',
                           date_trunc('week', now() AT TIME ZONE 'UTC'), interval '1 week') AS gs)
    SELECT to_char(w.ws, 'YYYY-MM-DD') AS week, count(e.id)::int AS n
    FROM weeks w LEFT JOIN enrollments e ON e.status = 'completed' AND e.completed_at >= w.a AND e.completed_at < w.b
    GROUP BY w.ws ORDER BY w.ws`);
  const top = await many(`SELECT c.title, c.status, count(e.id)::int AS n FROM courses c
    LEFT JOIN enrollments e ON e.course_id = c.id GROUP BY c.id ORDER BY n DESC, c.title LIMIT 5`);
  const guards = await guardSelfCheck(client);

  console.log('\n================ SEED COMPLETE ================');
  console.log('Rows:', JSON.stringify(counts));
  console.log('Courses by status:', byStatus.map((r) => `${r.status}=${r.n}`).join('  '));
  console.log('Enrollments by state:', byState.map((r) => `${r.status}=${r.n}`).join('  '));
  console.log('Busiest courses:', top.map((r) => `${r.title} (${r.n})`).join(' | '));
  console.log('\nDashboard preview:', JSON.stringify(headline));
  console.log('Completions per week (oldest first):', weekly.map((w) => `${w.week.slice(5)}:${w.n}`).join('  '));
  console.log('Alerts:', JSON.stringify(alerts), ' (badge shows active_alerts)');

  console.log('\nData consistency (all must be 0):');
  let bad = 0;
  for (const [name, value] of Object.entries(invariants)) {
    if (value !== 0) bad += 1;
    console.log(`  ${value === 0 ? 'OK ' : 'BAD'} ${name} = ${value}`);
  }
  console.log('\nGuards are live again (rolled back, nothing kept):');
  for (const g of guards) {
    if (!g.ok) bad += 1;
    console.log(`  ${g.ok ? 'OK ' : 'BAD'} ${g.label}  [${g.note}]`);
  }

  // Bulk-enrol demo: one paste that triggers every result type.
  const sheets = courseByKey.get('sheets');
  const notIn = learners.filter((l) => l.pool && l.active && !isEnrolled(sheets, l)).slice(0, 3);
  const alreadyIn = enrollments.filter((e) => e.course === sheets).slice(0, 2).map((e) => e.learner);
  const paste = [...notIn.map((l) => l.email), ...alreadyIn.map((l) => l.email), `nobody.here@${DOMAIN}`, instructors[1].email, 'not-an-email'];

  console.log('\n---------------- DEMO CREDENTIALS (for SUBMISSION.md) ----------------');
  console.log(`Instructor : instructor@${DOMAIN} / ${INSTRUCTOR_PASSWORD}`);
  console.log(`            (also rahul.verma@${DOMAIN} and ananya.iyer@${DOMAIN}, same password)`);
  console.log(`Learner    : learner@${DOMAIN} / ${LEARNER_PASSWORD}   (${demo.name}: every progress state)`);
  console.log(`Learner 2  : learner2@${DOMAIN} / ${LEARNER_PASSWORD}  (has an active inactivity alert)`);
  console.log(`Deactivated: former.employee@${DOMAIN} (login is refused)`);
  console.log('All other learners use the same learner password.');
  console.log('\n---------------- TRY THESE ----------------');
  console.log(`Publish refused  : course "${courseByKey.get('managers').title}" has no lessons`);
  console.log(`Bulk enrol into  : ${sheets.title}  (course id ${sheets.id})`);
  console.log('Paste this list (expect: 3 enrolled, 2 already_enrolled, 1 unknown, 1 not_a_learner, 1 invalid_email):');
  console.log(paste.map((e) => `  ${e}`).join('\n'));
  console.log(`\nDates are relative to ${fmt(NOW)}. Re-run with --reset before a demo to refresh them.`);

  if (bad > 0) {
    process.exitCode = 1;
    console.log(`\n${bad} check(s) failed. See the BAD lines above.`);
  }
}

main().catch((err) => {
  console.error(`\nSeed failed: ${err.message}`);
  if (process.env.DEBUG) console.error(err);
  process.exitCode = 1;
});