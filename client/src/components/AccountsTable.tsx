import type { Account } from '../api/client';

interface AccountsTableProps {
  accounts: Account[];
}

export function AccountsTable({ accounts }: AccountsTableProps) {
  return (
    <section className="card" aria-labelledby="accounts-heading">
      <div className="card-header">
        <h2 id="accounts-heading" className="card-title">Account Balances (SQLite Ledger)</h2>
      </div>

      <div tabIndex={0} role="region" aria-labelledby="accounts-caption" className="table-wrapper">
        <table
          className="accounts-table"
          style={{ ['--col-2' as string]: '"Holder"', ['--col-3' as string]: '"Balance"' }}
        >
          <caption id="accounts-caption">Simulated VPA accounts with optimistic locking</caption>
          <thead>
            <tr>
              <th scope="col">VPA</th>
              <th scope="col">Holder</th>
              <th scope="col">Balance</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((acc) => (
              <tr key={acc.vpa}>
                <th scope="row" className="mono">{acc.vpa}</th>
                <td>{acc.holderName}</td>
                <td className="amount-cell">₹{acc.balance.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
