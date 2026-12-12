import type { Transaction } from '../api/client';

interface LedgerTableProps {
  transactions: Transaction[];
}

export function LedgerTable({ transactions }: LedgerTableProps) {
  return (
    <section className="card" aria-labelledby="ledger-heading">
      <div className="card-header">
        <h2 id="ledger-heading" className="card-title">Transaction History</h2>
        <span className="muted">Latest 20 records</span>
      </div>

      <div tabIndex={0} role="region" aria-labelledby="ledger-caption" className="table-wrapper">
        <table
          className="ledger-table"
          style={{
            ['--col-2' as string]: '"From"',
            ['--col-3' as string]: '"To"',
            ['--col-4' as string]: '"Amount"',
            ['--col-5' as string]: '"Status"',
            ['--col-6' as string]: '"Reason"',
            ['--col-7' as string]: '"Bridge"',
            ['--col-8' as string]: '"Hops"',
          }}
        >
          <caption id="ledger-caption">Settled and rejected offline mesh payments</caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col">Reason</th>
              <th scope="col">Bridge</th>
              <th scope="col">Hops</th>
              <th scope="col">Settled At</th>
            </tr>
          </thead>
          <tbody>
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={9} className="muted">
                  No transactions yet. Create an offline payment, gossip, and flush bridges to settle.
                </td>
              </tr>
            ) : (
              transactions.map((tx) => (
                <tr key={tx.id}>
                  <th scope="row" className="mono">#{tx.id}</th>
                  <td className="mono">{tx.senderVpa}</td>
                  <td className="mono">{tx.receiverVpa}</td>
                  <td className="amount-cell">₹{tx.amount.toFixed(2)}</td>
                  <td>
                    <span className={`outcome-badge outcome-${tx.status}`}>
                      <span aria-hidden="true">{tx.status === 'SETTLED' ? '✓' : '✕'}</span>
                      {tx.status}
                    </span>
                  </td>
                  <td className="muted mono">{tx.reason ?? '—'}</td>
                  <td className="mono">{tx.bridgeNodeId}</td>
                  <td className="mono">{tx.hopCount}</td>
                  <td className="muted">{new Date(tx.settledAt).toLocaleTimeString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
