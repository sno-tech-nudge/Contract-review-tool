// The standard operating procedure for the tool: what it is for, how a review
// works, roles, how to use it, guardrails and upkeep. Shown from the footer
// ("How to use this tool"). Plain text only: no contract or register data.

export const SOP_SECTIONS = [
  { id: "sop-purpose", label: "Purpose" },
  { id: "sop-how", label: "How a review works" },
  { id: "sop-roles", label: "Roles" },
  { id: "sop-use", label: "How to use it" },
  { id: "sop-guardrails", label: "Guardrails" },
  { id: "sop-upkeep", label: "Keeping it accurate" },
  { id: "sop-trouble", label: "Troubleshooting" },
  { id: "sop-glossary", label: "Glossary" },
] as const;

const HOW = [
  ["Upload", "PDF, Word or text, up to 25 MB. Scanned pages are read in your browser."],
  ["Read and split", "The text of each page is read and split into clauses."],
  ["Type and entity", "The type comes from the contract's title and wording, from corrections the team has made on similar contracts, or, when the title names no type, from the contract register. The entity comes from the names in the contract; \"NLF\" in capitals means The/Nudge."],
  ["Facts and register", "Value, duration, counterparty and its size are read from the contract; donor and programme come from the register when the counterparty is in it."],
  ["Four checks", "Boilerplate: each clause against the closest clause in our signed contracts of the same type and the clause library; a clause is reported missing only when our past contracts of that type normally have it. Legal: FCRA, CSR, income tax, GST, the DPDP Act, stamp duty, governing law and safeguarding, plus the constitutions of AIC delta and The/Nudge. Business: the team's own rules and limits. Register: the signing entity, the contract type against the register's nature, and whether a grant names its donor."],
  ["Findings and risk score", "Every finding cites the passage it is about. Team feedback mutes, lowers or raises checks per contract type. With AI on, Gemini adds a summary, extra risks and answers in Ask; any AI point whose quote is not found in the contract is left out."],
  ["A legal reviewer signs off", "A person reads the findings and the contract and approves through the usual sign-off. Their votes, flagged misses and corrections teach the tool."],
] as const;

function Section({ id, n, title, children }: { id: string; n: number; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="sop__section">
      <h3>
        <span className="sop__idx">/{String(n).padStart(2, "0")}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

export function SopContent() {
  return (
    <div className="sop">
      <Section id="sop-purpose" n={1} title="Purpose and scope">
        <p>
          The tool gives The/Nudge, AIC delta and the*spark a first, consistent read of every contract before a person signs off. It flags risky or missing terms, checks the contract
          against the law, our constitutions, our own rules and our past contracts, and points to the exact passage each time.
        </p>
        <p>
          <strong>Who uses it:</strong> programme teams sending contracts for review, the legal reviewers who sign off, and admins who look after the rules, register and accounts.
        </p>
        <p>
          <strong>What it covers:</strong> grants and sub-grants, CSR agreements, MoUs, partnerships, incubation agreements, service and consultancy contracts, NDAs, employment and
          fellowship letters, donations and leases, in PDF (including scanned) or Word.
        </p>
        <p>
          <strong>What it does not replace:</strong> a legal reviewer&apos;s judgement. Every contract still needs a person to read the findings, decide what matters and approve it
          through the usual sign-off.
        </p>
      </Section>

      <Section id="sop-how" n={2} title="How a review works">
        <p>A review takes under a minute and runs in this order.</p>
        <ol className="steps">
          {HOW.map(([title, text], i) => (
            <li key={title}>
              <span className="idx">/{String(i + 1).padStart(2, "0")}</span>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p>Every change the tool makes from feedback is listed on the Learning page and can be undone.</p>
      </Section>

      <Section id="sop-roles" n={3} title="Roles and access">
        <p>
          Everyone signs in with their own work email and password; there are no shared logins. An admin adds people on the Team page, which gives a one-time link to set a password.
          Sessions last 30 days, and an admin can switch an account off at any time.
        </p>
        <div className="table-wrap">
          <table className="table sop__table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Who should have it</th>
                <th>Can do</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Admin</td>
                <td>The tool&apos;s owners (one or two people)</td>
                <td>Everything, plus add, change and switch off accounts, and export all data</td>
              </tr>
              <tr>
                <td>Legal reviewer</td>
                <td>People who sign off contracts</td>
                <td>Everything a member can, plus edit the contract register and custom clauses. Their feedback votes count double</td>
              </tr>
              <tr>
                <td>Member</td>
                <td>Programme and operations staff</td>
                <td>Upload and review contracts, give feedback, flag misses, use Ask, file contracts in the repository, edit rules</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul>
          <li>Give each person the lowest role that lets them do their job. Most people are members.</li>
          <li>Switch off an account the day someone leaves; do not delete it, so their past feedback keeps its history.</li>
          <li>Never share a password or sign in as someone else.</li>
        </ul>
      </Section>

      <Section id="sop-use" n={4} title="How to use it">
        <h4>A. Review a contract</h4>
        <ol>
          <li>On Review (the home page), drop the contract into the upload box. For a scanned PDF, keep the tab open until text recognition finishes.</li>
          <li>Leave the type on &ldquo;Detect automatically&rdquo; unless you know it; you can change it afterwards.</li>
          <li>When the review opens, check the contract type and entity under the title. If either is wrong, pick the right one and the checks re-run. &ldquo;from the contract register&rdquo; means the register decided the type because the title did not.</li>
          <li>Read the Overview: risk score, summary, &ldquo;Start here&rdquo; (the points that matter most), anything to escalate, the deal (our role, whose paper, source of funds), key terms, the register card and contract facts. Check our role first: every judgement of a clause depends on which side we are on.</li>
          <li>Work through Boilerplate, Legal and Business. Click a quote to jump to the passage; copy suggested wording where offered. Press j and k to step through findings.</li>
          <li>Use Export report for a printable copy to send with the contract for sign-off.</li>
        </ol>
        <h4>B. Correct the facts</h4>
        <p>Under Overview, Contract facts shows value, duration, counterparty and its size, plus donor and programme from the register. Edit a wrong or missing value and save; the checks re-run, and rules with exceptions use these facts.</p>
        <h4>C. Give feedback</h4>
        <p>On any finding, choose Useful or Not relevant and say why. Repeated votes lower or mute a check for that kind of contract. Muted findings are never deleted: they sit folded at the end of each tab, and the change can be undone on the Learning page.</p>
        <h4>D. Flag a miss</h4>
        <p>Select the passage in the contract, click Flag a miss, describe the problem and set how serious it is. Flags collect on the Learning page, where recurring ones can become business rules.</p>
        <h4>E. Ask about the contract</h4>
        <p>The Ask tab answers questions about this contract with references to the passages and the register. With AI off it still answers from the automated checks and the register.</p>
        <h4>F. File a signed contract</h4>
        <p>When a contract is final and signed, click Add to repository, or upload it on the Repository page with its type and entity. File only final, signed versions or approved templates, and mark templates as templates.</p>
        <h4>G. Keep the contract register up to date</h4>
        <ol>
          <li>Export the programme&apos;s contract database as CSV. Columns read: Programme, With (the counterparty), Purpose, Contract link, Nature, Status, Entity (NLF or AIC), Donor, Remarks.</li>
          <li>On Register, click Import a register, choose the file, name it, give its date, check the preview and import. Importing under the same name replaces that register&apos;s rows.</li>
          <li>For a single change, edit the row. Add other names when a counterparty appears under a different name in its contracts.</li>
          <li>Re-run open reviews so they pick up the change.</li>
        </ol>
        <h4>H. Rules and the clause library</h4>
        <p>On Rules, switch built-in legal checks off, change their severity or add exceptions (by value, duration, counterparty, donor or programme), and add business rules for what the team checks by hand. The Clause library holds the standard wording offered in findings.</p>
      </Section>

      <Section id="sop-guardrails" n={5} title="Guardrails">
        <h4>Human sign-off</h4>
        <ul>
          <li>No contract is signed on the tool&apos;s say-so. A legal reviewer reads the findings and the contract and signs off.</li>
          <li>A pass means the contract addresses a point, not that the wording is legally sufficient. A low risk score is not an approval.</li>
          <li>Do not send the tool&apos;s findings or report to a counterparty as legal advice. Turn them into your own comments.</li>
        </ul>
        <h4>Confidentiality</h4>
        <ul>
          <li>Contracts and the contract register are confidential. Upload only contracts of The/Nudge, AIC delta or the*spark that you are entitled to see.</li>
          <li>Files are kept in private storage and shown only to signed-in team members. Do not download copies to personal devices or share them outside the team.</li>
          <li>The tool&apos;s source code is public. Real contract text, register rows, counterparty or donor names, passwords and keys never go into the code, its test examples or its documentation.</li>
        </ul>
        <h4>AI and outside services</h4>
        <ul>
          <li>AI (Google Gemini) is optional; the badge in the top bar shows whether it is on. When it is on, the contract&apos;s text and the review context, including the register&apos;s record for that counterparty, are sent to Google. When AI is off, no contract text goes to any AI service.</li>
          <li>Treat AI findings and Ask answers as leads to check against the passage they cite, never as facts.</li>
          <li>Do not connect other outside services without the admin&apos;s agreement.</li>
        </ul>
        <h4>Known limits</h4>
        <ul>
          <li>Checks look for wording. Unusual phrasing can be missed, and a clause can be flagged when it is handled elsewhere.</li>
          <li>Text read from scanned pages can contain small errors; a finding then opens the right page instead of highlighting the words.</li>
          <li>Legal checks reflect the law when each rule was written. The Income-tax Act, 2025 replaced the 1961 Act from 1 April 2026; rules cite 1961 section numbers with that note.</li>
          <li>The constitution checks are only as current as the incorporation documents, MoA and AoA they were read from.</li>
          <li>The register is only as good as the last import. A wrong nature, entity or donor there produces wrong warnings.</li>
        </ul>
        <h4>Feedback discipline</h4>
        <ul>
          <li>Vote on what the finding says, not on whether you like the result. Muting a check to lower a score hides real risk from the next reviewer.</li>
          <li>Deleting a review removes it and its file for good; there is no undo.</li>
        </ul>
      </Section>

      <Section id="sop-upkeep" n={6} title="Keeping it accurate">
        <div className="table-wrap">
          <table className="table sop__table">
            <thead>
              <tr>
                <th>Task</th>
                <th>How often</th>
                <th>Owner</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>File every signed contract and approved template in the repository, with the right type and entity</td>
                <td>As each contract is signed</td>
                <td>Whoever closes the contract</td>
              </tr>
              <tr>
                <td>Re-import the contract register from the programme&apos;s latest database</td>
                <td>Monthly, and after a batch of new contracts</td>
                <td>Admin or legal reviewer</td>
              </tr>
              <tr>
                <td>Review flagged misses; turn recurring ones into rules or dismiss them</td>
                <td>Every two weeks</td>
                <td>Legal reviewer</td>
              </tr>
              <tr>
                <td>Look over muted and lowered checks; undo any that hide real risk</td>
                <td>Monthly</td>
                <td>Legal reviewer</td>
              </tr>
              <tr>
                <td>Check business rules and exceptions against current policy</td>
                <td>Quarterly, and when a policy changes</td>
                <td>Admin</td>
              </tr>
              <tr>
                <td>Ask the tool&apos;s maintainer to update legal rules when a law or our MoA and AoA change</td>
                <td>When it happens</td>
                <td>Legal reviewer</td>
              </tr>
              <tr>
                <td>Review the team list; switch off people who have left</td>
                <td>Monthly</td>
                <td>Admin</td>
              </tr>
              <tr>
                <td>Export all data from the Team page as a backup</td>
                <td>Quarterly</td>
                <td>Admin</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>Afterwards, re-run the reviews still in progress so they use the latest repository, rules and register.</p>
      </Section>

      <Section id="sop-trouble" n={7} title="Troubleshooting">
        <div className="table-wrap">
          <table className="table sop__table">
            <thead>
              <tr>
                <th>Problem</th>
                <th>What to do</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Wrong contract type or entity</td>
                <td>Pick the right one beside the title; the checks re-run, and a corrected type trains detection</td>
              </tr>
              <tr>
                <td>A finding points at the wrong passage, or none</td>
                <td>Scanned pages can carry small text errors; the finding opens the page instead. Check it by eye</td>
              </tr>
              <tr>
                <td>A check keeps firing where it does not apply</td>
                <td>Mark it Not relevant with a reason. If it is wrong for a whole kind of contract, add an exception on Rules</td>
              </tr>
              <tr>
                <td>The register card does not appear</td>
                <td>The counterparty&apos;s name in the register does not match the contract. Add the contract&apos;s version under other names on its register row, then re-run</td>
              </tr>
              <tr>
                <td>A register warning is wrong</td>
                <td>Fix the register row, or re-import the corrected CSV, then re-run</td>
              </tr>
              <tr>
                <td>Upload fails</td>
                <td>Use PDF, Word or text under 25 MB. For a scanned PDF, keep the tab open until text recognition finishes</td>
              </tr>
              <tr>
                <td>The AI review did not complete</td>
                <td>Click Try again. The rule-based review is complete without it</td>
              </tr>
              <tr>
                <td>Forgotten password</td>
                <td>Ask an admin for a new set-password link from the Team page</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="sop-glossary" n={8} title="Glossary">
        <dl className="sop__terms">
          <dt>Finding</dt>
          <dd>One result of a check: an issue (clay, needs fixing), a check (gold, look at it) or a pass (moss, addressed).</dd>
          <dt>Severity</dt>
          <dd>Critical: could make the contract invalid, unenforceable or non-compliant, or expose us to significant loss; fix before signing. Important: weakens our position or is likely to cause a dispute; should be fixed. Drafting: grammar, consistency or formatting. Confirm: a fact the tool cannot verify, such as an address, a registration or who signs.</dd>
          <dt>Escalate</dt>
          <dd>Goes to the CS, senior management or external counsel: unlimited liability for us, a restraint that binds us, assigning our own IP, foreign law or a foreign counterparty, FCRA funds passing on, guarantees or advances, property, related parties, or litigation.</dd>
          <dt>Risk score</dt>
          <dd>0 to 100 from the open issues and checks, weighted by severity: under 20 low risk, 20 to 49 needs attention, 50 and above high risk.</dd>
          <dt>Repository</dt>
          <dd>Our store of signed contracts and approved templates that new contracts are compared against.</dd>
          <dt>Clause library</dt>
          <dd>Approved standard wording offered as suggested text in findings.</dd>
          <dt>Contract register</dt>
          <dd>The team&apos;s record of each programme&apos;s contracts: counterparty, nature, entity, donor and status.</dd>
          <dt>Entity</dt>
          <dd>The organisation on our side: The/Nudge, AIC delta (run by AIC NCore) or the*spark.</dd>
          <dt>Muted</dt>
          <dd>A check the team&apos;s feedback has switched off for one kind of contract; still shown, folded away.</dd>
          <dt>Flag a miss</dt>
          <dd>A note that the tool missed something, which can become a new business rule.</dd>
        </dl>
      </Section>
    </div>
  );
}
