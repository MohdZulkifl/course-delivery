import { Link } from 'react-router-dom'

const accounts = [
  {
    role: 'Instructor',
    email: 'instructor@trainco.example',
    password: 'Instructor#2026',
    detail: 'Dashboard, course management, learner progress, and alerts.',
  },
  {
    role: 'Learner',
    email: 'learner@trainco.example',
    password: 'Learner#2026',
    detail: 'A sample learner account with courses across progress states.',
  },
]

export default function DemoAccounts({ onUseAccount }) {
  return (
    <aside className="demo-accounts" aria-labelledby="demo-accounts-title">
      <p className="form-eyebrow">TRY THE DEMO</p>
      <h2 id="demo-accounts-title">Demo accounts</h2>
      <p className="demo-intro">Choose a role to fill in its sample login details.</p>
      <div className="demo-account-list">
        {accounts.map((account) => (
          <article className="demo-account-card" key={account.role}>
            <div className="demo-account-heading">
              <span className="demo-account-icon" aria-hidden="true">{account.role === 'Instructor' ? 'I' : 'L'}</span>
              <div><h3>{account.role}</h3><p>{account.detail}</p></div>
            </div>
            <dl className="demo-credentials">
              <div><dt>Email</dt><dd>{account.email}</dd></div>
              <div><dt>Password</dt><dd>{account.password}</dd></div>
            </dl>
            {onUseAccount ? (
              <button className="demo-use-button" type="button" onClick={() => onUseAccount(account)}>
                Use {account.role.toLowerCase()} account <span aria-hidden="true">→</span>
              </button>
            ) : (
              <Link className="demo-use-button" to="/login">
                Go to sign in <span aria-hidden="true">→</span>
              </Link>
            )}
          </article>
        ))}
      </div>
      <p className="demo-note">Demo accounts require the seed data to be present in the database.</p>
    </aside>
  )
}
