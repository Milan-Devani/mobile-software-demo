import { getAllWarrantyClaims } from '../utils/warrantyUtils.js';
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { dispatchNotification } from '../services/notificationService.js';
import { generateInvoicePdfBuffer } from '../services/pdfService.js';

export const getJobInvoice = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const job = await db.jobs.findById(jobId);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    let invoice = await db.invoices.getByJobId(job.id);
    if (!invoice) {
      // Auto-generate invoice from job details if not yet generated
      invoice = await db.invoices.createOrUpdateForJob({
        jobId: job.id,
        userId: req.user?.id,
      });
    }

    const shop = await db.shops.getProfile();

    const allClaims = getAllWarrantyClaims(job);
    res.json({
      success: true,
      data: {
        invoice,
        job: { ...job, warranty_claims: allClaims },
        shop,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const generateInvoice = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const { warranty_days = 90, notes = '' } = req.body;

    const invoice = await db.invoices.createOrUpdateForJob({
      jobId,
      warrantyDays: warranty_days,
      notes,
      userId: req.user.id,
    });

    const job = await db.jobs.findById(jobId);
    const shop = await db.shops.getProfile();

    res.json({
      success: true,
      message: 'Invoice created / refreshed successfully.',
      data: {
        invoice,
        job,
        shop,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const resendInvoice = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const { channels = ['EMAIL', 'WHATSAPP'], targetPhone, customPhone, phone } = req.body || {};

    const job = await db.jobs.findById(jobId);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    let customer = await db.customers.findById(job.customer_id);
    if (!customer) {
      customer = {
        id: job.customer_id || 'unknown',
        full_name: job.customer_name || 'Customer',
        phone: targetPhone || customPhone || phone || '',
      };
    }

    const directPhone = (targetPhone || customPhone || phone || '').trim();
    let effectiveChannels = (Array.isArray(channels) ? channels : ['EMAIL', 'WHATSAPP']).filter(c => c !== 'SMS');
    if (directPhone) {
      customer = {
        ...customer,
        phone: directPhone,
        whatsapp_number: directPhone,
        alternate_whatsapp: null,
      };
      if (!req.body.channels) {
        effectiveChannels = ['WHATSAPP'];
      }
    }

    const result = await dispatchNotification({
      job,
      customer,
      type: 'INVOICE_GENERATED',
      channels: effectiveChannels,
    });

    if (!result.success) {
      const failure = result.results?.find((item) => !item.success);
      throw new AppError(failure?.error || 'No invoice was sent. Check the recipient and notification settings.', 502, 'NOTIFICATION_SEND_FAILED');
    }

    res.json({
      success: true,
      message: directPhone
        ? `Invoice dispatched to ${directPhone} successfully.`
        : 'Invoice dispatched through selected channels.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const downloadInvoicePdf = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const job = await db.jobs.findById(jobId); // matches id or job_number
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    let invoice = await db.invoices.getByJobId(job.id);
    if (!invoice) {
      invoice = await db.invoices.createOrUpdateForJob({
        jobId: job.id,
        userId: req.user?.id,
      });
    }

    const shop = await db.shops.getProfile();
    const clientBase = req.get('origin') || (env.CLIENT_URL && env.CLIENT_URL !== '*' && env.CLIENT_URL.startsWith('http') ? env.CLIENT_URL : env.APP_URL && env.APP_URL !== '*' && env.APP_URL.startsWith('http') ? env.APP_URL : (env.NODE_ENV === 'production' ? 'https://mobile-software-v2.vercel.app' : 'http://localhost:5173'));
    const trackingUrl = `${clientBase.replace(/\/+$/, '')}/repair/${job.job_number}/approval?token=${job.approval_token || ''}`;

    const pdfBuffer = await generateInvoicePdfBuffer({ job, invoice, shop, trackingUrl });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice_${job.job_number}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
};
