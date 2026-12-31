import { db, getRawLocalDb, ensureFreshSync } from '../db/db.js';
import { account, khataCash } from '../services/khataLedger.js';

export const getDashboardStats = async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    const [{ jobs }, { sales }] = await Promise.all([
      db.jobs.list({ limit: Infinity, hydrateLimit: 10, startDate, endDate }),
      db.sales.list({ limit: Infinity, startDate, endDate }),
      ensureFreshSync(5000, ['vendors', 'vendor_ledger']),
    ]);
    const today = new Date().toISOString().slice(0, 10);

    const counts = {
      TOTAL: jobs.length,
      RECEIVED: 0,
      DIAGNOSING: 0,
      ESTIMATE_SENT: 0,
      AWAITING_APPROVAL: 0,
      APPROVED: 0,
      REJECTED: 0,
      IN_PROGRESS: 0,
      TESTING: 0,
      READY_FOR_PICKUP: 0,
      DELIVERED: 0,
      CANCELLED: 0,
    };

    let totalPendingPayments = 0;
    let todayJobsCount = 0;
    let todayRevenue = 0;
    let totalRevenue = 0;

    for (const j of jobs) {
      if (counts[j.status] !== undefined) {
        counts[j.status] += 1;
      }

      if (!j.khata_vendor_id && j.balance_due && Number(j.balance_due) > 0 && !['CANCELLED', 'REJECTED'].includes(j.status)) {
        totalPendingPayments += Number(j.balance_due);
      }

      if (j.created_at && j.created_at.slice(0, 10) === today) {
        todayJobsCount += 1;
      }
    }

    // Calculate revenue from all completed payments
    // Look across job payments
    for (const j of jobs) {
      if (j.khata_vendor_id) continue; // Already counted from the dealer receipt, including unallocated advances.
      if (Array.isArray(j.payments)) {
        for (const p of j.payments) {
          totalRevenue += Number(p.amount || 0);
          if (p.paid_at && p.paid_at.slice(0, 10) === today) {
            todayRevenue += Number(p.amount || 0);
          }
        }
      } else {
        totalRevenue += Number(j.paid_amount || 0);
      }
    }

    const store = getRawLocalDb();
    const shopId = req.user?.shop_id || store.shops?.[0]?.id;
    for (const row of khataCash(store, shopId)) {
      const day = row.entry_date.slice(0,10);
      if (row.category !== 'Dealer receipt' || (startDate && day < startDate) || (endDate && day > endDate)) continue;
      const signed = row.entry_type === 'GOT' ? row.amount : -row.amount;
      totalRevenue += signed;
      if (day === today) todayRevenue += signed;
    }
    for (const vendor of store.vendors || []) {
      if (!vendor.khata || vendor.shop_id !== shopId) continue;
      const rows = store.vendor_ledger.filter(row => row.vendor_id === vendor.id);
      totalPendingPayments += Math.max(0, account(vendor, rows).receive / 100);
    }

    // Sales totals (sales invoices are collected in full at creation)
    let salesCollected = 0;
    let salesPending = 0;
    for (const s of sales) {
      salesCollected += Number(s.total_amount || 0);
      if (s.balance_due && Number(s.balance_due) > 0) {
        salesPending += Number(s.balance_due);
      }
    }

    // Recent 10 jobs
    const recentJobs = jobs.slice(0, 10);

    // Grouping for the pipeline overview
    const pipeline = [
      { status: 'RECEIVED', label: 'Received / Intake', count: counts.RECEIVED, color: 'sky' },
      { status: 'DIAGNOSING', label: 'Diagnosing', count: counts.DIAGNOSING, color: 'indigo' },
      { status: 'ESTIMATE_SENT', label: 'Estimate Sent', count: counts.ESTIMATE_SENT + counts.AWAITING_APPROVAL, color: 'amber' },
      { status: 'APPROVED', label: 'Approved', count: counts.APPROVED, color: 'blue' },
      { status: 'IN_PROGRESS', label: 'In Progress', count: counts.IN_PROGRESS, color: 'violet' },
      { status: 'TESTING', label: 'Quality Testing', count: counts.TESTING, color: 'purple' },
      { status: 'READY_FOR_PICKUP', label: 'Ready for Pickup', count: counts.READY_FOR_PICKUP, color: 'emerald' },
      { status: 'DELIVERED', label: 'Delivered / Completed', count: counts.DELIVERED, color: 'teal' },
      { status: 'REJECTED', label: 'Estimate Rejected', count: counts.REJECTED, color: 'rose' },
      { status: 'CANCELLED', label: 'Returned Unrepaired', count: counts.CANCELLED, color: 'amber' },
    ];

    res.json({
      success: true,
      data: {
        summary: {
          total_jobs: jobs.length,
          new_jobs: counts.RECEIVED,
          awaiting_diagnosis: counts.DIAGNOSING,
          awaiting_approval: counts.ESTIMATE_SENT + counts.AWAITING_APPROVAL,
          in_progress: counts.IN_PROGRESS,
          testing: counts.TESTING,
          ready_for_pickup: counts.READY_FOR_PICKUP,
          completed: counts.DELIVERED,
          cancelled: counts.CANCELLED,
          returned_unrepaired: counts.CANCELLED || 0,
          rejected: counts.REJECTED || 0,
          pending_payments: parseFloat((totalPendingPayments + salesPending).toFixed(2)),
          today_jobs: todayJobsCount,
          today_revenue: parseFloat(todayRevenue.toFixed(2)),
          total_revenue: parseFloat((totalRevenue + salesCollected).toFixed(2)),
          repair_balance: parseFloat(totalRevenue.toFixed(2)),
          sales_balance: parseFloat(salesCollected.toFixed(2)),
        },
        pipeline,
        recent_jobs: recentJobs,
      },
    });
  } catch (err) {
    next(err);
  }
};
