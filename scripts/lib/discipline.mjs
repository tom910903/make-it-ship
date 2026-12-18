// SessionStart discipline (absorbs Superpowers using-superpowers and its always-on rules; see THIRD_PARTY_NOTICES.md).

/** G47-8 (run 20261211-1105-e734): Before, a pluginRoot came first, unread since G47 (run 20261207-0930-f6d0) dropped the skill list,
 *  which Claude Code shows itself; now the options alone
 *  @param opts.proactive suggest the next skill (config `proactive`, default on; absorbs gstack proactive suggestions and its question format)
 *  @param opts.questions the questions setting (G41, run 20261202-0757-da3c; off by default). Before, an unclear request was always asked
 *  about; with it off the agent takes the likeliest reading and asks only before what leaves the machine or is hard to undo */
export function disciplineText({ proactive = true, questions = false } = {}) {
  return `<MAKE_IT_SHIP>
Make It Ship is installed. Its skills are invoked with the Skill tool; when one applies to the request, invoke it BEFORE answering, even for a question that looks simple.

Always, in every task (not only inside a run):
- Unclear request: ${questions ? 'ask before building, one question at a time, only what changes the result.'
    : 'take the likeliest reading and state it in one line in the reply; inside a run also record it (mis interview add, then mis interview resolve); outside a run nothing is written to the repository.'}
- Code change: write a failing test first, watch it fail, then the minimal code, then the whole suite (inside a run, only through mis check).
- Bug: find the root cause (reproduce, one hypothesis at a time) before changing code; never retry the same fix blindly.
- Done / passing / fixed: run the verification command and read its output first; report failures with the output.
- Review feedback: check each point against the code before applying it; push back with evidence when it is wrong.
- Independent work: hand separate tasks to subagents in parallel; keep authoring and reviewing in separate passes.
- Asking the user${questions ? '' : ' (with questions off, only before what leaves the machine or is hard to undo, unless the user asked for that action, and about a game request\'s 3D or 2D when it asks for neither)'}: restate the decision in one line, give your recommendation and why, then 2-4 concrete options (AskUserQuestion when available).${proactive ? `
- Next step: when a piece of work ends, suggest in one line the one skill that fits next (after a fix /make-it-ship:review, before merging /make-it-ship:ship, a failing test /make-it-ship:debug); do not run it unasked.` : ''}
</MAKE_IT_SHIP>`;
}
