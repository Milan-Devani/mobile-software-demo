import { safeErrorDetails } from '../utils/operationalLog.js';
import { v4 as uuidv4 } from 'uuid';
import { getAllWarrantyClaims } from '../utils/warrantyUtils.js';
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { dispatchNotification } from '../services/notificationService.js';
import { triggerAutoReviewInvitation } from '../services/reviewInvitationService.js';
import { generateJobSheetPdfBuffer } from '../services/pdfService.js';

const extractClientUrl = (req) => {
  const origin = req.get('origin');
  if (origin && origin.startsWith('http')) return origin.replace(/\/+$/, '');
  const referer = req.get('referer');
  if (referer && referer.startsWith('http')) {
    try {
      const parsed = new URL(referer);
      return `${parsed.protocol}//${parsed.host}`;
    } catch (_) {}
  }
  return null;
};

export const getJobs = async (req, res, next) => {
  try {
    const {
      status,
      customerId,
      technicianId,
      search = '',
      startDate = '',
      endDate = '',
      limit = 50,
      offset = 0,
      sortBy = 'created_at',
      sortDir = 'desc'
    } = req.query;

    const result = await db.jobs.list({
      status,
      customerId,
      technicianId,
      search,
      startDate,
      endDate,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      sortBy,
      sortDir
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const getJobById = async (req, res, next) => {
  try {
    const { id } = req.params;
    await db.jobs.refreshDetails();
    const job = await db.jobs.findById(id);

    if (!job) {
      throw new AppError('Repair Job not found.', 404, 'JOB_NOT_FOUND');
    }

    const allClaims = getAllWarrantyClaims(job);
    res.json({
      success: true,
      data: { job: { ...job, warranty_claims: allClaims } },
    });
  } catch (err) {
    next(err);
  }
};

export const createJob = async (req, res, next) => {
  try {
    const {
      customer_id,
      device_data, // { brand, model, color, storage_capacity, imei, serial_number, passcode, operating_system }
      device_id,
      assigned_technician_id,
      priority = 'NORMAL',
      customer_complaint,
      device_condition,
      accessories_received,
      photos = []
    } = req.body;

    if (!customer_id) {
      throw new AppError('Customer selection is required.', 400, 'CUSTOMER_REQUIRED');
    }

    if (!customer_complaint || customer_complaint.trim() === '') {
      throw new AppError('Customer complaint / reported issue is required.', 400, 'COMPLAINT_REQUIRED');
    }

    let finalDeviceId = device_id;

    // Create device if not already existing
    if (!finalDeviceId && device_data) {
      if (!device_data.brand || !device_data.model) {
        throw new AppError('Device brand and model are required.', 400, 'DEVICE_INFO_REQUIRED');
      }
      const imei = String(device_data.imei || '').trim();
      if (imei && !/^\d{15}$/.test(imei)) {
        throw new AppError('IMEI must be exactly 15 digits.', 400, 'INVALID_IMEI');
      }
      const newDevice = await db.devices.create({
        customer_id,
        brand: device_data.brand,
        model: device_data.model,
        color: device_data.color || '',
        storage_capacity: device_data.storage_capacity || '',
        imei,
        serial_number: device_data.serial_number || '',
        passcode: device_data.passcode || '',
        operating_system: device_data.operating_system || 'iOS',
        invoice_date: device_data.invoice_date || null,
        invoice_number: device_data.invoice_number || '',
        expiry_date: device_data.expiry_date || null,
        cosmetic_condition: device_data.cosmetic_condition || 'Wear And Tear',
      });
      finalDeviceId = newDevice.id;
    }

    if (!finalDeviceId) {
      throw new AppError('Device information is required to create a Job Sheet.', 400, 'DEVICE_REQUIRED');
    }

    const { service_type = 'Pending' } = req.body;

    const newJob = await db.jobs.create({
      jobData: {
        customer_id,
        device_id: finalDeviceId,
        assigned_technician_id: assigned_technician_id || null,
        priority,
        service_type,
        customer_complaint: customer_complaint.trim(),
        device_condition: device_condition || {},
        accessories_received: accessories_received || [],
      },
      userId: req.user.id,
    });

    // Save photos if provided
    if (Array.isArray(photos) && photos.length > 0) {
      for (const p of photos) {
        await db.attachments.create({
          jobId: newJob.id,
          fileType: 'DEVICE_CHECKIN_PHOTO',
          fileName: p.name || 'device_checkin.jpg',
          filePath: p.path || p.url,
          fileUrl: p.url,
          sizeBytes: p.size || 0,
          mimeType: p.mimeType || 'image/jpeg',
          userId: req.user.id,
        });
      }
    }

    // Load full job for response and notifications
    const fullJob = await db.jobs.findById(newJob.id);
    const customer = await db.customers.findById(customer_id);

    // Send asynchronous notification
    dispatchNotification({
      job: fullJob,
      customer,
      type: 'JOB_CREATED',
      metadata: { clientUrl: extractClientUrl(req) },
    }).catch(err => console.error("Notification dispatch error:", safeErrorDetails(err)));

    res.status(201).json({
      success: true,
      message: `Repair Job Sheet #${newJob.job_number} created successfully.`,
      data: { job: fullJob },
    });
  } catch (err) {
    next(err);
  }
};

export const updateJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const existing = await db.jobs.findById(id);
    if (!existing) {
      throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
    }

    if (['DELIVERED', 'CANCELLED'].includes(existing.status)) {
      throw new AppError(`Cannot edit a job with status "${existing.status}".`, 400, 'JOB_LOCKED');
    }

    const {
      customer_complaint,
      device_data,
      device_condition,
      accessories_received,
      assigned_technician_id,
      priority,
      estimated_delivery_date,
      internal_notes,
      ...otherUpdates
    } = req.body;

    // If device details are being updated
    if (device_data && existing.device_id) {
      await db.devices.update(existing.device_id, {
        ...(device_data.brand && { brand: device_data.brand }),
        ...(device_data.model && { model: device_data.model }),
        ...(device_data.color !== undefined && { color: device_data.color }),
        ...(device_data.storage_capacity !== undefined && { storage_capacity: device_data.storage_capacity }),
        ...(device_data.imei !== undefined && { imei: device_data.imei }),
        ...(device_data.serial_number !== undefined && { serial_number: device_data.serial_number }),
        ...(device_data.passcode !== undefined && { passcode: device_data.passcode }),
        ...(device_data.operating_system !== undefined && { operating_system: device_data.operating_system }),
      });
    }

    const updates = {
      ...otherUpdates,
      ...(customer_complaint !== undefined && { customer_complaint }),
      ...(device_condition !== undefined && { device_condition }),
      ...(accessories_received !== undefined && { accessories_received }),
      ...(assigned_technician_id !== undefined && { assigned_technician_id }),
      ...(priority !== undefined && { priority }),
      ...(estimated_delivery_date !== undefined && { estimated_delivery_date }),
      ...(internal_notes !== undefined && { internal_notes }),
    };

    if (req.body.status && req.body.status !== existing.status) {
      updates.status = req.body.status;
      await db.jobs.updateStatus(
        id,
        req.body.status,
        `Status Changed to ${req.body.status} (Job Sheet Edit)`,
        req.body.status_notes || `Status modified from ${existing.status} to ${req.body.status} by ${req.user.full_name || 'Staff'}.`,
        req.user.id
      );
    }

    await db.jobs.update(id, updates);
    const fullJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: 'Job Sheet updated successfully.',
      data: { job: fullJob },
    });
  } catch (err) {
    next(err);
  }
};

export const deleteJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const existing = await db.jobs.findById(id);
    if (!existing) {
      throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
    }

    await db.jobs.delete(id, req.user?.full_name || 'Staff');

    res.json({
      success: true,
      message: `Job Sheet #${existing.job_number} deleted successfully.`,
    });
  } catch (err) {
    next(err);
  }
};

export const bulkDeleteJobs = async (req, res, next) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No job IDs provided for bulk deletion.', 400, 'IDS_REQUIRED');
    }
    const count = await db.jobs.bulkDelete(ids, req.user?.full_name || 'Staff');
    res.json({
      success: true,
      message: `Successfully deleted ${count} job(s).`,
      data: { count },
    });
  } catch (err) {
    next(err);
  }
};

export const bulkUpdateJobStatus = async (req, res, next) => {
  try {
    const { ids, status, notes } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No job IDs provided for bulk update.', 400, 'IDS_REQUIRED');
    }
    if (!status) {
      throw new AppError('Status is required for bulk update.', 400, 'STATUS_REQUIRED');
    }

    // Delivered jobs cannot have status changed directly without reopening
    const validIds = [];
    const skippedDelivered = [];
    for (const id of ids) {
      const j = await db.jobs.findById(id);
      if (j && j.status === 'DELIVERED') {
        skippedDelivered.push(j.job_number || id);
      } else {
        validIds.push(id);
      }
    }

    if (validIds.length === 0 && skippedDelivered.length > 0) {
      throw new AppError(
        'Delivered jobs cannot have their status changed directly. Please reopen the job for warranty claims.',
        400,
        'DELIVERED_JOB_LOCKED'
      );
    }

    const updated = await db.jobs.bulkUpdateStatus({
      ids: validIds,
      status,
      actionTitle: `Bulk Status Update to ${status}`,
      notes: notes || `Batch updated by staff ${req.user?.full_name || 'Staff'}.`,
      userId: req.user?.id,
    });

    // When bulk-marking jobs as not repaired / returned unrepaired, nothing is owed.
    if (status === 'CANCELLED') {
      await Promise.all(
        validIds.map((id) => db.jobs.update(id, { balance_due: 0 }).catch(() => null))
      );
    }

    res.json({
      success: true,
      message: skippedDelivered.length > 0
        ? `Updated status to ${status} for ${updated.length} job(s). Note: ${skippedDelivered.length} delivered job(s) were skipped (must be reopened first).`
        : `Updated status to ${status} for ${updated.length} job(s).`,
      data: { count: updated.length, updated, skippedDelivered },
    });
  } catch (err) {
    next(err);
  }
};

export const startDiagnosis = async (req, res, next) => {
  try {
    const { id } = req.params;
    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (job.status !== 'RECEIVED') {
      throw new AppError(`Cannot start diagnosis from status "${job.status}". Expected: RECEIVED.`, 400, 'INVALID_STATUS_TRANSITION');
    }

    await db.jobs.updateStatus(
      id,
      'DIAGNOSING',
      'Diagnostic Assessment Started',
      `Technician ${req.user.full_name} has begun device bench testing and inspection.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: 'Device moved to Diagnosing stage.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const saveDiagnosis = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reported_issue, technician_findings, root_cause, recommended_solution, internal_technician_notes } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (['DELIVERED', 'CANCELLED'].includes(job.status)) {
      throw new AppError(`Cannot update diagnosis for ${job.status} job. Reopen job first.`, 400, 'JOB_LOCKED');
    }

    if (!recommended_solution) {
      throw new AppError('Recommended solution is required.', 400, 'DIAGNOSIS_DATA_REQUIRED');
    }

    const effectiveFindings = technician_findings || root_cause || recommended_solution || '';

    const diagnosis = await db.diagnoses.upsert({
      jobId: id,
      reportedIssue: reported_issue || job.customer_complaint,
      technicianFindings: effectiveFindings,
      rootCause: root_cause || '',
      recommendedSolution: recommended_solution,
      internalNotes: internal_technician_notes || '',
      userId: req.user.id,
    });

    await db.jobs.updateStatus(
      id,
      job.status === 'RECEIVED' ? 'DIAGNOSING' : job.status,
      'Diagnosis Findings Recorded',
      `Root cause: ${(root_cause || 'N/A').slice(0, 100)}. Solution: ${recommended_solution.slice(0, 100)}...`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: 'Diagnosis saved successfully.',
      data: { diagnosis, job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const saveEstimate = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      labor_charge,
      items,
      discount,
      discount_type = 'AMOUNT',
      discount_value = 0,
      tax_rate,
      notes,
      valid_until,
      send_notification = true,
      target_status
    } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (['DELIVERED', 'CANCELLED'].includes(job.status)) {
      throw new AppError(`Cannot create estimate for ${job.status} job.`, 400, 'JOB_LOCKED');
    }

    const estimate = await db.estimates.save({
      jobId: id,
      laborCharge: labor_charge || 0,
      items: items || [],
      discount: discount || 0,
      discountType: discount_type,
      discountValue: discount_value !== undefined ? discount_value : (discount || 0),
      taxRate: tax_rate !== undefined ? tax_rate : 8.25,
      notes: notes || '',
      validUntil: valid_until,
      userId: req.user.id,
    });

    const isFreeWarranty = estimate.total_amount === 0 || (job.is_warranty_claim && (job.warranty_same_issue || job.warranty_free_rework));
    const isDirectApproval = ['APPROVED', 'IN_PROGRESS'].includes(target_status);

    if (isFreeWarranty) {
      await db.jobs.update(id, {
        approval_status: 'APPROVED',
        approval_decision_at: new Date().toISOString(),
        approval_notes: 'Covered under warranty - Pre-authorized free rework',
        warranty_same_issue: true,
        warranty_free_rework: true,
        balance_due: 0.00,
        total_amount: 0.00,
      });

      await db.jobs.updateStatus(
        id,
        ['DIAGNOSING', 'RECEIVED', 'ESTIMATE_SENT'].includes(job.status) ? 'APPROVED' : job.status,
        'Free Warranty Rework Authorized',
        'Total amount is ₹0.00 (covered under warranty). Customer authorization pre-approved.',
        req.user.id
      );
    } else if (isDirectApproval) {
      // Walk-in / over-the-counter approval: the shop owner directly confirms the
      // final price and moves the job forward without waiting for customer approval.
      await db.jobs.update(id, {
        approval_status: 'APPROVED',
        approval_decision_at: new Date().toISOString(),
        approval_notes: 'Approved directly by shop owner (walk-in / over-the-counter).',
      });

      await db.jobs.updateStatus(
        id,
        target_status,
        target_status === 'IN_PROGRESS' ? 'Repair Started (Direct Approval)' : 'Estimate Approved (Direct)',
        `Final repair cost ₹${estimate.total_amount.toFixed(2)} confirmed directly by shop owner.`,
        req.user.id
      );
    } else {
      await db.jobs.update(id, {
        approval_status: 'PENDING',
        warranty_same_issue: false,
      });

      // Move status to ESTIMATE_SENT (or AWAITING_APPROVAL)
      await db.jobs.updateStatus(
        id,
        'ESTIMATE_SENT',
        'Repair Estimate Generated & Sent',
        `Estimate of ₹${estimate.total_amount.toFixed(2)} prepared (Labor: ₹${estimate.labor_charge.toFixed(2)}, Parts: ₹${estimate.parts_subtotal.toFixed(2)}).`,
        req.user.id
      );
    }

    const updatedJob = await db.jobs.findById(id);
    const customer = await db.customers.findById(updatedJob.customer_id);

    if (send_notification && !isDirectApproval) {
      dispatchNotification({
        job: updatedJob,
        customer,
        type: isFreeWarranty ? 'JOB_REOPENED' : 'ESTIMATE_SENT',
        metadata: { clientUrl: extractClientUrl(req) },
      }).catch(err => console.error("Estimate notification error:", safeErrorDetails(err)));
    }

    res.json({
      success: true,
      message: isFreeWarranty
        ? 'Free warranty rework estimate confirmed (₹0 balance, pre-approved).'
        : isDirectApproval
          ? `Final repair cost ₹${estimate.total_amount.toFixed(2)} saved — job ${target_status === 'IN_PROGRESS' ? 'started' : 'approved'} directly.`
          : `Estimate of ₹${estimate.total_amount.toFixed(2)} saved and sent to customer.`,
      data: { estimate, job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

// PUBLIC CUSTOMER APPROVAL ENDPOINT
export const publicGetApprovalDetails = async (req, res, next) => {
  try {
    const { tokenOrJobNumber } = req.params;
    // findById matches id, job_number and approval_token.
    const job = await db.jobs.findById(tokenOrJobNumber);

    if (!job) {
      throw new AppError('Approval link is invalid or expired.', 404, 'APPROVAL_NOT_FOUND');
    }

    const shop = await db.shops.getProfile();

    // Sanitize response: do NOT expose internal technician notes
    const sanitizedJob = {
      job_number: job.job_number,
      status: job.status,
      approval_status: job.approval_status,
      approval_decision_at: job.approval_decision_at,
      customer_complaint: job.customer_complaint,
      customer: {
        full_name: job.customer?.full_name,
      },
      device: {
        brand: job.device?.brand,
        model: job.device?.model,
        color: job.device?.color,
      },
      diagnosis: job.diagnosis ? {
        reported_issue: job.diagnosis.reported_issue,
        recommended_solution: job.diagnosis.recommended_solution,
      } : null,
      estimate: job.estimate ? {
        labor_charge: job.estimate.labor_charge,
        parts_subtotal: job.estimate.parts_subtotal,
        discount: job.estimate.discount,
        discount_type: job.estimate.discount_type || 'AMOUNT',
        discount_value: job.estimate.discount_value !== undefined ? job.estimate.discount_value : job.estimate.discount,
        tax_amount: job.estimate.tax_amount,
        total_amount: job.estimate.total_amount,
        items: (job.estimate.items || []).map(i => ({
          item_name: i.item_name,
          warranty: i.warranty || '',
          quantity: i.quantity,
          unit_price: i.unit_price,
          total_price: i.total_price
        }))
      } : null,
      shop: {
        name: shop?.name,
        phone: shop?.phone,
        email: shop?.email,
        address: shop?.address,
        currency_symbol: shop?.currency_symbol,
        tagline: shop?.tagline,
        logo_url: shop?.logo_url,
        logo_url_dark: shop?.logo_url_dark,
        website: shop?.website,
        instagram_url: shop?.instagram_url,
        facebook_url: shop?.facebook_url,
        instagram_qr_url: shop?.instagram_qr_url,
        warranty_terms: shop?.warranty_terms,
      }
    };

    res.json({
      success: true,
      data: sanitizedJob,
    });
  } catch (err) {
    next(err);
  }
};

export const publicSubmitApproval = async (req, res, next) => {
  try {
    const { tokenOrJobNumber } = req.params;
    const { decision, reason = '' } = req.body; // decision: 'APPROVE' or 'REJECT'

    // findById matches id, job_number and approval_token.
    const job = await db.jobs.findById(tokenOrJobNumber);

    if (!job) {
      throw new AppError('Repair job not found or invalid approval link.', 404, 'JOB_NOT_FOUND');
    }

    const isJobClosed = ['DELIVERED', 'CANCELLED'].includes(job.status);
    const isPaymentSettled = (Number(job.balance_due || 0) <= 0 && (Number(job.paid_amount || 0) > 0 || Number(job.total_amount || 0) > 0)) || isJobClosed;
    if (isPaymentSettled || isJobClosed) {
      throw new AppError('Customer payment is already completed and this repair order has finalized. Approval link is deactivated.', 400, 'APPROVAL_LINK_CLOSED');
    }

    if (!['APPROVE', 'REJECT'].includes(decision)) {
      throw new AppError('Decision must be either APPROVE or REJECT.', 400, 'INVALID_DECISION');
    }

    const isApproved = decision === 'APPROVE';
    const newStatus = isApproved ? 'APPROVED' : 'REJECTED';

    // Duplicate submission guard - return current status if already decided
    if (job.approval_status === newStatus) {
      return res.json({
        success: true,
        message: isApproved ? 'Thank you! Your repair authorization was already confirmed.' : 'Repair estimate rejection is already recorded.',
        data: { job },
      });
    }

    await db.jobs.update(job.id, {
      approval_status: newStatus,
      approval_decision_at: new Date().toISOString(),
      rejection_reason: isApproved ? null : reason,
    });

    await db.jobs.updateStatus(
      job.id,
      newStatus,
      isApproved ? 'Customer Approved Repair Estimate' : 'Customer Rejected Repair Estimate',
      isApproved
        ? 'Customer confirmed and approved the repair estimate online.'
        : `Customer declined repair estimate. Reason: "${reason || 'No reason provided'}".`,
      null
    );

    const updatedJob = await db.jobs.findById(job.id);
    const customer = await db.customers.findById(updatedJob.customer_id);

    // Automatically send WhatsApp & Email notification acknowledging approval / rejection
    if (customer) {
      dispatchNotification({
        job: updatedJob,
        customer,
        type: isApproved ? 'ESTIMATE_APPROVED' : 'ESTIMATE_REJECTED',
        channels: ['EMAIL', 'WHATSAPP'],
        metadata: { reason, clientUrl: extractClientUrl(req) },
      }).catch(err => console.error("Estimate decision notification error:", safeErrorDetails(err)));
    }

    res.json({
      success: true,
      message: isApproved ? 'Thank you! Your repair authorization has been received.' : 'Repair estimate rejection recorded and notification sent to customer.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const startRepair = async (req, res, next) => {
  try {
    const { id } = req.params;
    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const isFreeWarranty = job.is_warranty_claim && (job.warranty_same_issue || job.warranty_free_rework || (job.approval_status === 'APPROVED' && Number(job.balance_due || 0) === 0));
    if (job.status !== 'APPROVED' && !(isFreeWarranty && ['DIAGNOSING', 'RECEIVED', 'APPROVED', 'ESTIMATE_SENT', 'AWAITING_APPROVAL'].includes(job.status))) {
      throw new AppError(`Cannot start repair when status is "${job.status}". Estimate must be APPROVED by customer first.`, 400, 'APPROVAL_REQUIRED');
    }

    // Deduct stock for parts attached to the estimate (only for new/chargeable repairs, skip duplicate deduction on same-issue warranty rework)
    if (!isFreeWarranty || !job.warranty_same_issue) {
      const estimate = await db.estimates.getByJobId(id);
      if (estimate && Array.isArray(estimate.items)) {
        for (const item of estimate.items) {
          if (item.part_id) {
            try {
              await db.parts.adjustStock({
                partId: item.part_id,
                quantityChange: -item.quantity,
                movementType: 'JOB_USAGE',
                referenceNumber: job.job_number,
                notes: `Component used for Job #${job.job_number} repair`,
                jobId: job.id,
                userId: req.user.id,
              });
            } catch (stockErr) {
              console.warn("[Jobs] Stock deduction warning", safeErrorDetails(stockErr));
            }
          }
        }
      }
    }

    await db.jobs.updateStatus(
      id,
      'IN_PROGRESS',
      isFreeWarranty ? 'Warranty Repair In Progress (Free Rework)' : 'Repair In Progress',
      isFreeWarranty
        ? `Technician ${req.user.full_name} commenced warranty rework on workbench (Covered under warranty - ₹0 balance).`
        : `Technician ${req.user.full_name} commenced hardware repair and replacement.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: 'Repair started. Status moved to IN_PROGRESS.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const completeRepair = async (req, res, next) => {
  try {
    const { id } = req.params;
    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (job.status !== 'IN_PROGRESS') {
      throw new AppError(`Cannot complete repair from status "${job.status}". Expected: IN_PROGRESS.`, 400, 'INVALID_TRANSITION');
    }

    await db.jobs.updateStatus(
      id,
      'TESTING',
      'Hardware Repair Finished - Testing Required',
      `Physical repair work completed by ${req.user.full_name}. Device sent to Quality Check testing bench.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: 'Repair finished. Device ready for Quality Check testing.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const saveTests = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tests = [] } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (['DELIVERED', 'CANCELLED'].includes(job.status)) {
      throw new AppError(`Cannot update tests for ${job.status} job. Reopen job first.`, 400, 'JOB_LOCKED');
    }

    const updatedTests = await db.tests.saveTests(id, tests, req.user.id);

    // Activity timeline entry
    const passedCount = updatedTests.filter(t => t.result === 'PASS').length;
    const failedCount = updatedTests.filter(t => t.result === 'FAIL').length;

    await db.jobs.updateStatus(
      id,
      job.status,
      'Quality Testing Checklist Updated',
      `Quality inspection updated: ${passedCount} PASS, ${failedCount} FAIL, ${updatedTests.length - passedCount - failedCount} NOT TESTED.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: 'Quality check tests saved.',
      data: { tests: updatedTests, job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const markReadyForPickup = async (req, res, next) => {
  try {
    const { id } = req.params;
    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (!['TESTING', 'IN_PROGRESS'].includes(job.status)) {
      throw new AppError(`Cannot mark ready for pickup from status "${job.status}". Expected: TESTING.`, 400, 'INVALID_TRANSITION');
    }

    // Verify QC tests
    const tests = await db.tests.getByJobId(id);
    const hasFailedTests = tests.some(t => t.result === 'FAIL');
    if (hasFailedTests) {
      throw new AppError('Cannot mark Ready for Pickup: One or more Quality Check tests have failed. Resolve failed tests or record pass before releasing device.', 400, 'TESTS_FAILED');
    }

    await db.jobs.updateStatus(
      id,
      'READY_FOR_PICKUP',
      'Device Marked Ready for Customer Pickup',
      `All quality checks verified. Device cleaned and packaged for pickup.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    const customer = await db.customers.findById(updatedJob.customer_id);

    // Notify customer
    dispatchNotification({
      job: updatedJob,
      customer,
      type: 'READY_FOR_PICKUP',
      metadata: { clientUrl: extractClientUrl(req) },
    }).catch(err => console.error("Ready for pickup notification error:", safeErrorDetails(err)));

    res.json({
      success: true,
      message: 'Device marked Ready for Pickup and customer notified.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const recordPickup = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      customer_tested_device,
      customer_acceptance_confirmed,
      customer_signature,
      delivery_notes,
      allow_payment_remaining = false,
      channels = ['EMAIL', 'WHATSAPP']
    } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (!customer_tested_device || !customer_acceptance_confirmed) {
      throw new AppError('Customer device testing and confirmation are required before handover.', 400, 'CUSTOMER_CONFIRMATION_REQUIRED');
    }

    // Check payment balance (waived for free warranty rework AND rejected estimate returns, or if staff authorized payment remaining)
    const isEstimateRejected = job.status === 'REJECTED' || job.approval_status === 'REJECTED';
    const isFreeWarranty = job.warranty_same_issue || job.warranty_free_rework || (job.is_warranty_claim && (Number(job.balance_due) === 0 || Number(job.total_amount) === 0));
    const finalStatus = isEstimateRejected ? 'CANCELLED' : 'DELIVERED';

    if (!isFreeWarranty && !isEstimateRejected && job.balance_due > 0 && !allow_payment_remaining) {
      throw new AppError(
        `Outstanding balance of ₹${Number(job.balance_due).toFixed(2)} must be settled before delivering device (or check "Payment Remaining" to proceed).`,
        400,
        'PAYMENT_PENDING'
      );
    }

    await db.jobs.update(id, {
      customer_tested_device: true,
      customer_acceptance_confirmed: true,
      customer_signature: customer_signature || null,
      delivery_notes: delivery_notes || '',
      delivered_at: new Date().toISOString(),
      delivered_by_user_id: req.user.id,
      status: finalStatus,
      ...(allow_payment_remaining ? { payment_remaining_authorized: true } : {}),
      ...(isEstimateRejected ? { balance_due: 0 } : {}),
    });

    await db.jobs.updateStatus(
      id,
      finalStatus,
      isEstimateRejected ? 'Device Handed Over Unrepaired (Estimate Declined)' : 'Device Delivered to Customer',
      isEstimateRejected
        ? `Device returned to customer in original intake condition without repair. Handled by staff ${req.user.full_name}.`
        : `Customer tested phone and signed confirmation: "Device received and working properly." Handled by staff ${req.user.full_name}.${job.balance_due > 0 && allow_payment_remaining ? ` (Delivered with pending balance of ₹${Number(job.balance_due).toFixed(2)})` : ''}`,
      req.user.id
    );

    if (!isEstimateRejected) {
      // Ensure final invoice is generated
      const invoice = await db.invoices.createOrUpdateForJob({ jobId: id, userId: req.user.id });
      // Trigger automated Google review invitation in background (non-blocking, idempotent)
      triggerAutoReviewInvitation({
        jobId: id,
        invoiceId: invoice?.id,
        clientUrl: extractClientUrl(req),
      }).catch((rErr) => console.warn("Review invitation trigger warning:", safeErrorDetails(rErr)));
    }

    const updatedJob = await db.jobs.findById(id);
    const customer = await db.customers.findById(updatedJob.customer_id);

    // Automatically send final receipt/handover notification via Email (Brevo) and WhatsApp
    dispatchNotification({
      job: updatedJob,
      customer,
      type: isEstimateRejected ? 'DEVICE_RETURNED_UNREPAIRED' : 'INVOICE_GENERATED',
      channels,
      metadata: { isWarrantyHandover: isFreeWarranty, isRejectedReturn: isEstimateRejected, clientUrl: extractClientUrl(req) },
    }).catch(err => console.error("Invoice delivery notification error:", safeErrorDetails(err)));

    res.json({
      success: true,
      message: isEstimateRejected
        ? 'Device successfully returned to customer in original condition.'
        : 'Job completed and device successfully delivered to customer.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const cancelJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason = 'Cancelled by staff or customer', amount } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    if (job.status === 'DELIVERED') {
      throw new AppError('Cannot cancel an already delivered job.', 400, 'CANNOT_CANCEL_DELIVERED');
    }

    // Nothing was repaired, so by default nothing is owed. If the shop owner
    // provided an estimate/charge amount (e.g. diagnostic fee), use that instead.
    const updates = {};
    const parsedAmount = amount !== undefined && amount !== null && amount !== '' ? Number(amount) : NaN;
    if (!Number.isNaN(parsedAmount) && parsedAmount >= 0) {
      updates.total_amount = parsedAmount;
      updates.balance_due = parsedAmount;
    } else {
      updates.balance_due = 0;
    }
    await db.jobs.update(id, updates);

    await db.jobs.updateStatus(
      id,
      'CANCELLED',
      'Repair Job Cancelled',
      `Reason: ${reason}. Processed by ${req.user.full_name}.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    // Notify the customer with an apology message (reason included) via Email & WhatsApp
    try {
      const customer = await db.customers.findById(updatedJob.customer_id);
      if (customer) {
        dispatchNotification({
          job: updatedJob,
          customer,
          type: 'NOT_REPAIRED',
          channels: ['EMAIL', 'WHATSAPP'],
          metadata: { reason, clientUrl: extractClientUrl(req) },
        }).catch((notifyErr) => console.warn("Not repaired notification warning:", safeErrorDetails(notifyErr)));
      }
    } catch (notifyErr) {
      console.warn("Not repaired notification lookup failed:", safeErrorDetails(notifyErr));
    }

    res.json({
      success: true,
      message: 'Job has been cancelled.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const reopenJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      reason = 'Warranty issue reported by customer',
      target_status = 'DIAGNOSING',
      notes = '',
      claim_type = 'SAME_ISSUE', // 'SAME_ISSUE' or 'NEW_ISSUE'
      warranty_rework_reason = '',
    } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const allowedStatuses = ['DELIVERED', 'CANCELLED', 'REJECTED'];
    if (!allowedStatuses.includes(job.status)) {
      throw new AppError(
        `Cannot reopen job with current status "${job.status}". Only delivered, cancelled, or rejected jobs can be reopened.`,
        400,
        'INVALID_REOPEN_STATUS'
      );
    }

    const validTargets = ['DIAGNOSING', 'ESTIMATE_SENT', 'IN_PROGRESS', 'RECEIVED', 'TESTING'];
    const finalTargetStatus = validTargets.includes(target_status) ? target_status : 'DIAGNOSING';
    const isEstimateRejected = job.approval_status === 'REJECTED';
    const isWarrantyClaim = job.status === 'DELIVERED' && !isEstimateRejected;
    const isSameIssue = isWarrantyClaim && (claim_type === 'SAME_ISSUE');
    const reopenCount = (job.reopen_count || 0) + 1;

    const deliveryDate = job.delivered_at || job.previous_delivered_at || null;
    const daysSinceDelivery = deliveryDate
      ? Math.max(0, Math.round((Date.now() - new Date(deliveryDate).getTime()) / (1000 * 60 * 60 * 24)))
      : 0;

    const allPrevClaims = getAllWarrantyClaims(job);
    const existingWarrantyHistory = Array.isArray(job.warranty_history) ? [...job.warranty_history] : [];
    let updatedWarrantyHistory = existingWarrantyHistory;

    if (isWarrantyClaim) {
      const newWarrantyEntry = {
        claim_number: reopenCount,
        claimed_at: new Date().toISOString(),
        claimed_by_name: req.user.full_name || req.user.email,
        claimed_by_id: req.user.id,
        claim_type: isSameIssue ? 'SAME_ISSUE' : 'NEW_ISSUE',
        is_free_rework: isSameIssue,
        days_after_delivery: daysSinceDelivery,
        // 1. Why mobile originally came for repair:
        initial_complaint: job.customer_complaint,
        initial_intake_date: job.created_at,
        initial_delivered_at: deliveryDate,
        initial_parts: (job.estimate?.items || []).map(i => ({
          item_name: i.item_name,
          warranty: i.warranty || '',
          quantity: i.quantity,
          unit_price: i.unit_price,
          total_price: i.total_price,
        })),
        initial_invoice_number: job.invoice?.invoice_number || null,
        initial_total_amount: job.previous_total_amount || job.total_amount,
        // 2. Why mobile came back during warranty time:
        warranty_issue: reason || 'Customer reported issue under warranty period',
        // 3. Why part change or repair is needed:
        rework_reason: warranty_rework_reason || notes || (isSameIssue ? 'Same issue rework' : 'New issue repair'),
        staff_notes: notes || '',
        status: 'ACTIVE',
      };

      const map = new Map();
      map.set(reopenCount, newWarrantyEntry);
      existingWarrantyHistory.forEach(c => {
        if (c && c.claim_number && !map.has(Number(c.claim_number))) {
          map.set(Number(c.claim_number), c);
        }
      });
      allPrevClaims.forEach(c => {
        if (c && c.claim_number && !map.has(Number(c.claim_number))) {
          map.set(Number(c.claim_number), c);
        }
      });

      updatedWarrantyHistory = Array.from(map.values()).sort((a, b) => b.claim_number - a.claim_number);
    }

    const deviceCondition = { ...(job.device_condition || {}) };
    if (isWarrantyClaim) {
      deviceCondition.warranty_history = updatedWarrantyHistory;
      if (job.warranty_parts) {
        deviceCondition.warranty_parts = job.warranty_parts;
      }
    }

    const updatePayload = {
      status: finalTargetStatus,
      reopened_at: new Date().toISOString(),
      reopened_by_user_id: req.user.id,
      reopen_count: reopenCount,
      is_warranty_claim: isWarrantyClaim,
      warranty_claim_type: isSameIssue ? 'SAME_ISSUE' : (isWarrantyClaim ? 'NEW_ISSUE' : null),
      warranty_same_issue: isSameIssue,
      warranty_free_rework: isSameIssue,
      last_warranty_issue: isWarrantyClaim ? (reason || 'Customer returned under warranty') : null,
      warranty_rework_reason: isWarrantyClaim ? (warranty_rework_reason || notes || '') : null,
      warranty_history: updatedWarrantyHistory,
      device_condition: deviceCondition,
      reopen_notes: notes || '',
      customer_tested_device: false,
      customer_acceptance_confirmed: false,
      customer_signature: null,
      previous_delivered_at: deliveryDate,
      delivered_at: null,
    };

    if (isEstimateRejected) {
      // Job was returned or closed without repair because estimate was declined.
      // Reopening resets approval status to PENDING so owner can revise and resend quote to customer
      updatePayload.approval_status = 'PENDING';
      updatePayload.rejection_reason = null;
      updatePayload.is_warranty_claim = false;
      updatePayload.warranty_claim_type = null;
      updatePayload.warranty_same_issue = false;
      updatePayload.warranty_free_rework = false;
      updatePayload.last_warranty_issue = null;
      updatePayload.warranty_rework_reason = null;
      const estimate = await db.estimates.getByJobId(id);
      if (estimate && Number(estimate.total_amount) > 0) {
        updatePayload.total_amount = Number(estimate.total_amount);
        updatePayload.balance_due = Number(estimate.total_amount) - Number(job.paid_amount || 0);
      }
    } else if (isSameIssue) {
      // 1. Same issue: Customer approval is pre-authorized, no approval required
      updatePayload.approval_status = 'APPROVED';
      updatePayload.approval_decision_at = new Date().toISOString();
      updatePayload.approval_notes = 'Pre-approved under warranty: Free rework for same issue';
      // 2. No payment required: rework cost is ₹0
      const initialTotal = Number(job.total_amount) > 0
        ? job.total_amount
        : (job.previous_total_amount || job.paid_amount || job.estimate?.total_amount || 0);
      updatePayload.previous_total_amount = initialTotal;
      updatePayload.previous_balance_due = job.balance_due;
      updatePayload.total_amount = 0.00;
      updatePayload.balance_due = 0.00;
      updatePayload.payment_status = 'PAID';
    } else if (isWarrantyClaim) {
      updatePayload.approval_status = 'PENDING';
      updatePayload.warranty_same_issue = false;
    }

    await db.jobs.update(id, updatePayload);

    const statusTitle = isEstimateRejected
      ? `Job Reopened for Revised Estimate (${finalTargetStatus})`
      : isSameIssue
      ? `Job Reopened (Free Warranty Claim #${reopenCount})`
      : isWarrantyClaim
      ? `Job Reopened (Warranty Claim #${reopenCount} - Chargeable)`
      : `Job Reopened (${finalTargetStatus})`;

    const statusNotes = isEstimateRejected
      ? `Job reopened after estimate decline. Target: ${finalTargetStatus}. Notes: ${reason || 'Customer requested revised estimate'}. Staff: ${req.user.full_name || req.user.email}.`
      : `Customer Warranty Issue: ${reason || 'Customer reported issue under warranty period'}.${warranty_rework_reason ? ` Rework / Part Action: ${warranty_rework_reason}.` : ''} Moved to ${finalTargetStatus}. Staff: ${req.user.full_name || req.user.email}.${isSameIssue ? ' Covered under warranty: ₹0 balance, no approval needed.' : ''}${notes ? ` Staff notes: ${notes}` : ''}`;

    await db.jobs.updateStatus(
      id,
      finalTargetStatus,
      statusTitle,
      statusNotes,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    if (!isEstimateRejected) {
      try {
        const customer = await db.customers.findById(updatedJob.customer_id);
        dispatchNotification({
          job: updatedJob,
          customer,
          type: 'JOB_REOPENED',
          metadata: { clientUrl: extractClientUrl(req) },
        }).catch((notifyErr) => console.warn("Reopen notification ignored:", safeErrorDetails(notifyErr)));
      } catch (notifyErr) {
        console.warn("Reopen notification error:", safeErrorDetails(notifyErr));
      }
    }

    res.json({
      success: true,
      message: isEstimateRejected
        ? `Job #${job.job_number} reopened! You can now revise the estimate and send it to the customer.`
        : isSameIssue
        ? `Job #${job.job_number} reopened under Warranty Claim! Free rework authorized (₹0 balance, pre-approved). Stage set to ${finalTargetStatus}.`
        : isWarrantyClaim
        ? `Job #${job.job_number} reopened under Warranty Claim! Stage set to ${finalTargetStatus}.`
        : `Job #${job.job_number} successfully reopened! Stage set to ${finalTargetStatus}.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const authorizeWarrantyRework = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { is_same_issue = true, notes = 'Free warranty rework authorized by shop' } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const updatePayload = {
      is_warranty_claim: true,
      warranty_same_issue: is_same_issue,
      warranty_free_rework: is_same_issue,
      warranty_claim_type: is_same_issue ? 'SAME_ISSUE' : 'NEW_ISSUE',
      reopen_notes: notes || job.reopen_notes,
    };

    if (is_same_issue) {
      updatePayload.approval_status = 'APPROVED';
      updatePayload.approval_decision_at = new Date().toISOString();
      updatePayload.approval_notes = 'Pre-authorized under warranty: Free rework for same issue';
      updatePayload.previous_total_amount = job.previous_total_amount || job.total_amount;
      updatePayload.previous_balance_due = job.previous_balance_due || job.balance_due;
      updatePayload.total_amount = 0.00;
      updatePayload.balance_due = 0.00;
      updatePayload.payment_status = 'PAID';
    } else {
      updatePayload.approval_status = 'PENDING';
    }

    await db.jobs.update(id, updatePayload);

    await db.jobs.updateStatus(
      id,
      job.status,
      is_same_issue ? 'Warranty Rework Authorized (Free - Same Issue)' : 'Warranty Settings Updated',
      `Shop staff ${req.user.full_name}: ${notes}. ${is_same_issue ? 'Pre-authorized under warranty. No customer approval or payment required (₹0 balance due).' : 'New issue: requires customer approval.'}`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);
    res.json({
      success: true,
      message: is_same_issue
        ? `Job #${job.job_number} authorized as Free Warranty Rework! Customer approval and payment set to ₹0.`
        : `Job #${job.job_number} warranty status updated.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};


export const updateWarrantyDetails = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      claim_number,
      last_warranty_issue,
      warranty_rework_reason,
      reopen_notes,
    } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const allClaims = getAllWarrantyClaims(job);
    const targetClaimNumber = claim_number ? Number(claim_number) : (job.reopen_count || 1);

    const map = new Map();
    allClaims.forEach(c => map.set(c.claim_number, { ...c }));

    const existingEntry = map.get(targetClaimNumber) || {
      claim_number: targetClaimNumber,
      claimed_at: new Date().toISOString(),
      claimed_by_name: req.user.full_name || req.user.email,
      claim_type: 'SAME_ISSUE',
      is_free_rework: true,
      status: targetClaimNumber === (job.reopen_count || 1) ? 'ACTIVE' : 'COMPLETED',
    };

    map.set(targetClaimNumber, {
      ...existingEntry,
      warranty_issue: last_warranty_issue !== undefined ? last_warranty_issue : (existingEntry.warranty_issue || existingEntry.reason),
      rework_reason: warranty_rework_reason !== undefined ? warranty_rework_reason : (existingEntry.rework_reason || existingEntry.notes),
      staff_notes: reopen_notes !== undefined ? reopen_notes : existingEntry.staff_notes,
      updated_at: new Date().toISOString(),
      updated_by_name: req.user.full_name || req.user.email,
    });

    const updatedHistory = Array.from(map.values()).sort((a, b) => b.claim_number - a.claim_number);

    const deviceCondition = { ...(job.device_condition || {}) };
    deviceCondition.warranty_history = updatedHistory;

    const updatePayload = {
      warranty_history: updatedHistory,
      device_condition: deviceCondition,
    };

    if (targetClaimNumber === (job.reopen_count || 1)) {
      if (last_warranty_issue !== undefined) updatePayload.last_warranty_issue = last_warranty_issue;
      if (warranty_rework_reason !== undefined) updatePayload.warranty_rework_reason = warranty_rework_reason;
      if (reopen_notes !== undefined) updatePayload.reopen_notes = reopen_notes;
    }

    await db.jobs.update(id, updatePayload);

    await db.jobs.updateStatus(
      id,
      job.status,
      `Warranty Details Updated (Claim #${targetClaimNumber})`,
      `Claim #${targetClaimNumber} issue: "${last_warranty_issue || 'N/A'}". Rework action: "${warranty_rework_reason || 'N/A'}". Updated by ${req.user.full_name || req.user.email}.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: `Warranty Claim #${targetClaimNumber} audit details updated successfully.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const saveWarrantyParts = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { items = [], notes = '', claim_number } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const targetClaimNumber = claim_number ? Number(claim_number) : (job.reopen_count || 1);

    const existingParts = (Array.isArray(job.warranty_parts) && job.warranty_parts.length > 0)
      ? job.warranty_parts
      : (Array.isArray(job.device_condition?.warranty_parts)
          ? job.device_condition.warranty_parts
          : []);

    // Keep parts from other claims
    const otherClaimsParts = existingParts.filter(
      (p) => p.claim_number && Number(p.claim_number) !== targetClaimNumber
    );

    const prevThisClaimParts = existingParts.filter(
      (p) => !p.claim_number || Number(p.claim_number) === targetClaimNumber
    );

    // Process new parts
    const newClaimParts = items.map((it) => {
      const parsedQty = Math.max(1, parseInt(it.quantity, 10) || 1);
      return {
        id: it.id || uuidv4(),
        job_id: id,
        claim_number: targetClaimNumber,
        part_id: it.part_id || null,
        item_name: (it.item_name || 'Replacement Component').trim(),
        warranty: (it.warranty || 'Continue Existing Warranty').trim(),
        quantity: parsedQty,
        unit_price: 0.00,
        original_price: Math.max(0, parseFloat(it.unit_price) || 0),
        total_price: 0.00,
        notes: (notes || it.notes || '').trim(),
        created_at: it.created_at || new Date().toISOString(),
        created_by_name: req.user.full_name || req.user.email,
      };
    });

    // Reconcile inventory adjustments for this claim
    for (const p of newClaimParts) {
      if (p.part_id) {
        try {
          const prev = prevThisClaimParts.find((prevP) => prevP.part_id === p.part_id);
          const diff = prev ? (p.quantity - prev.quantity) : p.quantity;
          if (diff !== 0) {
            await db.parts.adjustStock(
              p.part_id,
              -diff,
              `Warranty Claim #${targetClaimNumber} Free Rework for Job #${job.job_number}`
            );
          }
        } catch (stockErr) {
          console.warn("Warranty part stock deduction notice:", safeErrorDetails(stockErr));
        }
      }
    }

    const updatedWarrantyParts = [...otherClaimsParts, ...newClaimParts];

    const deviceCondition = { ...(job.device_condition || {}) };
    deviceCondition.warranty_parts = updatedWarrantyParts;

    const updatePayload = {
      warranty_parts: updatedWarrantyParts,
      device_condition: deviceCondition,
    };

    // If job was in DIAGNOSING, advance it to IN_PROGRESS (workbench)
    if (['DIAGNOSING', 'RECEIVED', 'ESTIMATE_SENT'].includes(job.status)) {
      updatePayload.status = 'IN_PROGRESS';
      updatePayload.approval_status = 'APPROVED';
      updatePayload.approval_decision_at = new Date().toISOString();
      updatePayload.approval_notes = 'Covered under warranty - Pre-authorized free rework';
    }

    await db.jobs.update(id, updatePayload);

    await db.jobs.updateStatus(
      id,
      updatePayload.status || job.status,
      `Warranty Replacement Parts Saved (Claim #${targetClaimNumber})`,
      `${newClaimParts.length} replacement part(s) recorded under 100% free warranty rework. Pre-authorized at ₹0.00. Logged by ${req.user.full_name || req.user.email}.${notes ? ` Notes: ${notes}` : ''}`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: `Warranty replacement parts successfully recorded (${newClaimParts.length} parts).`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const addWarrantyPart = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      part_id,
      item_name,
      warranty = '30 Days',
      quantity = 1,
      notes = '',
      claim_number,
    } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const targetClaimNumber = claim_number ? Number(claim_number) : (job.reopen_count || 1);
    const parsedQty = Math.max(1, parseInt(quantity, 10) || 1);

    const newPart = {
      id: uuidv4(),
      job_id: id,
      claim_number: targetClaimNumber,
      part_id: part_id || null,
      item_name: (item_name || 'Replacement Hardware Component').trim(),
      warranty: (warranty || '30 Days').trim(),
      quantity: parsedQty,
      unit_price: 0.00,
      total_price: 0.00,
      notes: (notes || '').trim(),
      created_at: new Date().toISOString(),
      created_by_name: req.user.full_name || req.user.email,
    };

    const existingWarrantyParts = (Array.isArray(job.warranty_parts) && job.warranty_parts.length > 0)
      ? [...job.warranty_parts]
      : (Array.isArray(job.device_condition?.warranty_parts)
          ? [...job.device_condition.warranty_parts]
          : []);
    const updatedWarrantyParts = [...existingWarrantyParts, newPart];

    const deviceCondition = { ...(job.device_condition || {}) };
    deviceCondition.warranty_parts = updatedWarrantyParts;

    // If part_id is from inventory, deduct stock
    if (part_id) {
      try {
        await db.parts.adjustStock(
          part_id,
          -parsedQty,
          `Warranty Claim #${targetClaimNumber} Free Rework for Job #${job.job_number}`
        );
      } catch (stockErr) {
        console.warn("Warranty part stock deduction notice:", safeErrorDetails(stockErr));
      }
    }

    const updatePayload = {
      warranty_parts: updatedWarrantyParts,
      device_condition: deviceCondition,
    };

    // If job was in DIAGNOSING, advance it to IN_PROGRESS or APPROVED without sending estimate
    if (['DIAGNOSING', 'RECEIVED', 'ESTIMATE_SENT'].includes(job.status)) {
      updatePayload.status = 'IN_PROGRESS';
      updatePayload.approval_status = 'APPROVED';
    }

    await db.jobs.update(id, updatePayload);

    await db.jobs.updateStatus(
      id,
      updatePayload.status || job.status,
      `Warranty Replacement Part Added (Claim #${targetClaimNumber})`,
      `Part: "${newPart.item_name}" (Qty: ${newPart.quantity}, Warranty: ${newPart.warranty}). Free rework authorized at ₹0.00. Logged by ${req.user.full_name || req.user.email}.${notes ? ` Notes: ${notes}` : ''}`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: `Warranty replacement part "${newPart.item_name}" added at ₹0.00 (Free Rework).`,
      data: { job: updatedJob, part: newPart },
    });
  } catch (err) {
    next(err);
  }
};

export const deleteWarrantyPart = async (req, res, next) => {
  try {
    const { id, partId } = req.params;
    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const existingParts = (Array.isArray(job.warranty_parts) && job.warranty_parts.length > 0)
      ? job.warranty_parts
      : (Array.isArray(job.device_condition?.warranty_parts)
          ? job.device_condition.warranty_parts
          : []);
    const removedPart = existingParts.find(p => p.id === partId);
    const updatedParts = existingParts.filter(p => p.id !== partId);

    // If removed part had part_id, restore inventory
    if (removedPart && removedPart.part_id) {
      try {
        await db.parts.adjustStock(
          removedPart.part_id,
          removedPart.quantity || 1,
          `Restored warranty part for Job #${job.job_number}`
        );
      } catch (stockErr) {
        console.warn("Warranty part stock restore notice:", safeErrorDetails(stockErr));
      }
    }

    const deviceCondition = { ...(job.device_condition || {}) };
    deviceCondition.warranty_parts = updatedParts;

    await db.jobs.update(id, {
      warranty_parts: updatedParts,
      device_condition: deviceCondition,
    });

    await db.jobs.updateStatus(
      id,
      job.status,
      'Warranty Replacement Part Removed',
      `Removed part "${removedPart?.item_name || 'Hardware Part'}" from warranty rework. Updated by ${req.user.full_name || req.user.email}.`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: 'Warranty replacement part removed successfully.',
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const updateJobStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes, send_notification = false } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const validStatuses = [
      'RECEIVED',
      'DIAGNOSING',
      'ESTIMATE_SENT',
      'APPROVED',
      'REJECTED',
      'IN_PROGRESS',
      'TESTING',
      'READY_FOR_PICKUP',
      'DELIVERED',
      'CANCELLED',
    ];

    if (!status || !validStatuses.includes(status)) {
      throw new AppError(
        `Invalid status "${status}". Allowed values: ${validStatuses.join(', ')}`,
        400,
        'INVALID_STATUS'
      );
    }

    if (job.status === 'DELIVERED') {
      throw new AppError(
        'Device has already been delivered. Status cannot be changed directly. To process a warranty claim or return, please click "Reopen Job".',
        400,
        'DELIVERED_STATUS_LOCKED'
      );
    }

    if (status === job.status) {
      return res.json({
        success: true,
        message: `Job #${job.job_number} is already in ${status} status.`,
        data: { job },
      });
    }

    const actionTitle = `Status Changed to ${status} (Owner Override)`;
    const actionNotes = notes?.trim()
      ? `Status changed from ${job.status} to ${status}. Notes: ${notes.trim()} (Staff: ${req.user.full_name || 'Owner'}).`
      : `Status changed from ${job.status} to ${status} by ${req.user.full_name || 'Shop Owner'}.`;

    const jobUpdates = {};

    if (status === 'DELIVERED') {
      jobUpdates.delivered_at = new Date().toISOString();
      jobUpdates.delivered_by_user_id = req.user.id;
      jobUpdates.customer_tested_device = true;
      jobUpdates.customer_acceptance_confirmed = true;
    } else if (status === 'REJECTED') {
      jobUpdates.approval_status = 'REJECTED';
      jobUpdates.rejection_reason = notes?.trim() || job.rejection_reason || 'Declined by customer';
      jobUpdates.approval_decision_at = new Date().toISOString();
    } else if (status === 'CANCELLED') {
      // Nothing was repaired, so nothing is owed by the customer.
      jobUpdates.balance_due = 0;
    } else if (status === 'APPROVED') {
      jobUpdates.approval_status = 'APPROVED';
      jobUpdates.approval_decision_at = new Date().toISOString();
    } else if (['RECEIVED', 'DIAGNOSING', 'IN_PROGRESS', 'TESTING'].includes(status)) {
      if (job.status === 'DELIVERED') {
        jobUpdates.customer_acceptance_confirmed = false;
        jobUpdates.delivered_at = null;
      }
    }

    if (Object.keys(jobUpdates).length > 0) {
      await db.jobs.update(id, jobUpdates);
    }

    await db.jobs.updateStatus(
      id,
      status,
      actionTitle,
      actionNotes,
      req.user.id
    );

    if (status === 'DELIVERED') {
      const inv = await db.invoices.createOrUpdateForJob({ jobId: id, userId: req.user.id }).catch(() => {});
      if (job.approval_status !== 'REJECTED') {
        triggerAutoReviewInvitation({
          jobId: id,
          invoiceId: inv?.id,
          clientUrl: extractClientUrl(req),
        }).catch((rErr) => console.warn("Review invitation trigger warning:", safeErrorDetails(rErr)));
      }
    }

    const updatedJob = await db.jobs.findById(id);

    if (send_notification || status === 'REJECTED') {
      try {
        const customer = await db.customers.findById(updatedJob.customer_id);
        const notificationType = status === 'DELIVERED'
          ? (updatedJob.approval_status === 'REJECTED' ? 'DEVICE_RETURNED_UNREPAIRED' : 'INVOICE_GENERATED')
          : status === 'READY_FOR_PICKUP'
          ? 'READY_FOR_PICKUP'
          : status === 'REJECTED'
          ? 'ESTIMATE_REJECTED'
          : 'STATUS_UPDATE';

        dispatchNotification({
          job: updatedJob,
          customer,
          type: notificationType,
          metadata: { clientUrl: extractClientUrl(req) },
        }).catch((notifyErr) => console.warn("Status notification error:", safeErrorDetails(notifyErr)));
      } catch (err) {
        console.warn("Customer notification failed:", safeErrorDetails(err));
      }
    }

    res.json({
      success: true,
      message: `Job #${job.job_number} status successfully updated to ${status}.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const applyDiscount = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { discount_type = 'AMOUNT', discount_value = 0, notes = '' } = req.body;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const isJobClosed = ['DELIVERED', 'CANCELLED'].includes(job.status);
    const isPaymentSettled = (Number(job.balance_due || 0) <= 0 && (Number(job.paid_amount || 0) > 0 || Number(job.total_amount || 0) > 0)) || isJobClosed;
    if (isPaymentSettled) {
      throw new AppError('Payment has already been settled in full. Discounts cannot be modified after settlement.', 400, 'PAYMENT_ALREADY_SETTLED');
    }

    const isPercentage = String(discount_type).toUpperCase() === 'PERCENTAGE';
    const numValue = Math.max(0, parseFloat(discount_value) || 0);

    const estimate = await db.estimates.getByJobId(id);
    let baseSubtotal = 0;
    const taxRate = job.tax_rate !== undefined ? job.tax_rate : (estimate?.tax_rate || 0);

    if (estimate && ((estimate.parts_subtotal || 0) > 0 || (estimate.labor_charge || 0) > 0)) {
      baseSubtotal = (estimate.parts_subtotal || 0) + (estimate.labor_charge || 0);
    } else if (job.subtotal > 0) {
      baseSubtotal = job.subtotal;
    } else {
      baseSubtotal = Math.max(0, (job.total_amount || 0) + (job.discount || 0));
    }

    let parsedDiscount = 0;
    let finalDiscountValue = 0;

    if (isPercentage) {
      const clampedPercent = Math.min(100, numValue);
      parsedDiscount = parseFloat(((baseSubtotal * clampedPercent) / 100).toFixed(2));
      finalDiscountValue = clampedPercent;
    } else {
      parsedDiscount = Math.min(baseSubtotal, numValue);
      finalDiscountValue = numValue;
    }

    const subtotalAfterDiscount = Math.max(0, baseSubtotal - parsedDiscount);
    const taxAmount = parseFloat(((subtotalAfterDiscount * (taxRate || 0)) / 100).toFixed(2));
    const newTotal = parseFloat((subtotalAfterDiscount + taxAmount).toFixed(2));
    const paidAmount = job.paid_amount || 0;
    const newBalanceDue = Math.max(0, parseFloat((newTotal - paidAmount).toFixed(2)));

    // Update job
    await db.jobs.update(id, {
      discount: parsedDiscount,
      discount_type: isPercentage ? 'PERCENTAGE' : 'AMOUNT',
      discount_value: finalDiscountValue,
      subtotal: parseFloat(baseSubtotal.toFixed(2)),
      tax_amount: taxAmount,
      total_amount: newTotal,
      balance_due: newBalanceDue,
      payment_status: newBalanceDue === 0 && paidAmount > 0 ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'UNPAID'),
    });

    // Update estimate if exists
    if (estimate) {
      await db.estimates.updateDiscount({
        jobId: id,
        discount: parsedDiscount,
        discountType: isPercentage ? 'PERCENTAGE' : 'AMOUNT',
        discountValue: finalDiscountValue,
        taxAmount,
        totalAmount: newTotal,
      });
    }

    // Refresh invoice
    await db.invoices.createOrUpdateForJob({ jobId: id, userId: req.user.id }).catch(() => {});

    // Log history
    await db.jobs.updateStatus(
      id,
      job.status,
      'Discount Applied',
      `Discount updated: ${isPercentage ? `${finalDiscountValue}%` : `₹${finalDiscountValue.toFixed(2)}`} applied. New Total: ₹${newTotal.toFixed(2)}, Balance Due: ₹${newBalanceDue.toFixed(2)}.${notes ? ` (${notes})` : ''}`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: `Discount successfully applied. New total: ₹${newTotal.toFixed(2)}.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const updateFinalCost = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { final_cost, notes = '' } = req.body;

    const parsedCost = parseFloat(final_cost);
    if (isNaN(parsedCost) || parsedCost < 0) {
      throw new AppError('Final repair cost must be a valid non-negative number.', 400, 'INVALID_COST');
    }

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const previousTotal = Number(job.total_amount || 0);
    const paidAmount = Number(job.paid_amount || 0);
    const newBalance = Math.max(0, parseFloat((parsedCost - paidAmount).toFixed(2)));
    const paymentStatus = (parsedCost > 0 && newBalance === 0) ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'UNPAID');
    const diff = parseFloat((parsedCost - previousTotal).toFixed(2));

    await db.jobs.update(id, {
      total_amount: parsedCost,
      subtotal: job.subtotal ? parseFloat(((job.subtotal || 0) + diff).toFixed(2)) : parsedCost,
      balance_due: newBalance,
      payment_status: paymentStatus,
    });

    // Update estimate if exists so estimate & invoice match
    const est = await db.estimates.getByJobId(id);
    if (est) {
      await db.estimates.updateDiscount({
        jobId: id,
        discount: est.discount || 0,
        discountType: est.discount_type || 'AMOUNT',
        discountValue: est.discount_value || 0,
        taxAmount: est.tax_amount || 0,
        totalAmount: parsedCost,
      });
      if (diff > 0) {
        est.labor_charge = parseFloat(((est.labor_charge || 0) + diff).toFixed(2));
        est.subtotal = parseFloat(((est.subtotal || 0) + diff).toFixed(2));
        est.total_amount = parsedCost;
      }
    }

    // Synchronize invoice
    await db.invoices.createOrUpdateForJob({ jobId: id, userId: req.user.id }).catch(() => {});

    // Log history
    await db.jobs.updateStatus(
      id,
      job.status,
      'Total Repair Cost Updated',
      `Final repair cost adjusted from ₹${previousTotal.toFixed(2)} to ₹${parsedCost.toFixed(2)}. Remaining balance: ₹${newBalance.toFixed(2)}.${notes ? ` Notes: ${notes}` : ''}`,
      req.user.id
    );

    const updatedJob = await db.jobs.findById(id);

    res.json({
      success: true,
      message: `Total repair cost successfully updated to ₹${parsedCost.toFixed(2)}.`,
      data: { job: updatedJob },
    });
  } catch (err) {
    next(err);
  }
};

export const downloadJobSheetPdf = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const job = await db.jobs.findById(jobId); // matches id or job_number
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const shop = await db.shops.getProfile();
    const clientBase = req.get('origin') || (env.CLIENT_URL && env.CLIENT_URL !== '*' && env.CLIENT_URL.startsWith('http') ? env.CLIENT_URL : env.APP_URL && env.APP_URL !== '*' && env.APP_URL.startsWith('http') ? env.APP_URL : (env.NODE_ENV === 'production' ? '' : 'http://localhost:5173'));
    const trackingUrl = clientBase ? `${clientBase.replace(/\/+$/, '')}/repair/${job.job_number}/approval?token=${job.approval_token || ''}` : '';

    const pdfBuffer = await generateJobSheetPdfBuffer({ job, shop, trackingUrl });

    const cleanNum = (job.job_number || 'SO').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Service_Order_${cleanNum}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
};




/* ============================================================================
   SEND TO SPECIALIST PARTNER (VENDOR) — migration 005
   ----------------------------------------------------------------------------
   ADDITIVE FEATURE. These functions do not touch, call or modify:
     - POST /api/vendors/transactions/send  (existing batch chalan flow)
     - any existing job lifecycle transition
     - the dashboard APIs (/stats, /analytics)
   They only create/read the `vendor_mobiles.repair_job_id` link (migration 005).
   ========================================================================== */

const ACTIVE_VENDOR_STATUSES = ['PENDING', 'IN_REPAIR', 'WAITING_PARTS', 'READY_FOR_RETURN'];
const CLOSED_JOB_STATUSES = ['CANCELLED', 'REJECTED'];

const isJobClosed = (job) => CLOSED_JOB_STATUSES.includes(String(job?.status || '').toUpperCase());
const isActiveVendorLink = (row) =>
  ACTIVE_VENDOR_STATUSES.includes(String(row?.current_status || '').toUpperCase());

/**
 * POST /api/jobs/:id/send-to-vendor
 * Body: { vendor_id, estimated_cost, expected_back_date, notes }
 */
export const sendJobToVendor = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { vendor_id, estimated_cost, expected_back_date, notes } = req.body || {};

    if (!vendor_id) {
      throw new AppError('Please select a specialist partner.', 400, 'VENDOR_REQUIRED');
    }

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
    if (isJobClosed(job)) {
      throw new AppError('This job is closed and cannot be sent to a partner.', 400, 'JOB_CLOSED');
    }

    const existingLinks = await db.job_vendor_links.listForJob(job.id);
    if (existingLinks.some(isActiveVendorLink)) {
      throw new AppError(
        'This job is already with a specialist partner. Receive it back before sending again.',
        409,
        'ALREADY_AT_VENDOR',
      );
    }

    const vendor = await db.vendors.findById(vendor_id);
    if (!vendor) throw new AppError('Selected specialist partner was not found.', 404, 'VENDOR_NOT_FOUND');

    const device = job.device || {};
    const customer = job.customer || {};

    const linkRecord = await db.job_vendor_links.createForJob({
      repair_job_id: job.id,
      vendor_id: vendor.id,
      brand: device.brand || '',
      model: device.model || '',
      imei: device.imei || device.serial_number || '',
      customer_name: customer.full_name || '',
      repair_problem: job.customer_complaint || '',
      condition: device.cosmetic_condition || '',
      estimated_cost: estimated_cost || 0,
      expected_return_date: expected_back_date || null,
      notes: notes || '',
      created_by: req.user?.full_name || req.user?.email || 'Staff',
    });

    const sentAt = new Date().toISOString();

    // Job-level snapshot (nullable columns added by migration 005)
    try {
      await db.jobs.update(job.id, {
        vendor_sent_at: sentAt,
        ...(expected_back_date ? { vendor_expected_back_date: expected_back_date } : {}),
      });
    } catch (updateErr) {
      // The vendor link is the source of truth - never fail the send for this
      console.warn("Could not stamp vendor_sent_at on job:", safeErrorDetails(updateErr));
    }

    res.status(201).json({
      success: true,
      message: `Device sent to ${vendor.name || 'specialist partner'}.`,
      data: {
        link: linkRecord,
        vendor: {
          id: vendor.id,
          name: vendor.name,
          phone: vendor.mobile || vendor.phone || '',
          specialty: vendor.specialty || '',
        },
        sent_at: sentAt,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/jobs/:id/vendor-status
 * Returns where the device currently is. Internal endpoint — it is safe to
 * include partner details here because it requires authentication.
 */
export const getVendorStatus = async (req, res, next) => {
  try {
    const { id } = req.params;

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const links = await db.job_vendor_links.listForJob(job.id);
    if (!links || links.length === 0) {
      return res.json({ success: true, data: { at_vendor: false } });
    }

    const activeLink = links.find(isActiveVendorLink);

    // Device is back: no active link → report the history but not "at vendor"
    if (!activeLink) {
      const lastLink = links[0];
      let lastVendor = null;
      try {
        lastVendor = await db.vendors.findById(lastLink.vendor_id);
      } catch (_) {
        lastVendor = null;
      }
      return res.json({
        success: true,
        data: {
          at_vendor: false,
          vendor_name: lastVendor?.name || 'Specialist Partner',
          status: lastLink.current_status || 'RETURNED',
          sent_date: lastLink.sent_date || lastLink.created_at || null,
          returned_date: lastLink.returned_date || null,
          actual_cost: parseFloat(lastLink.actual_cost) || 0,
          link_id: lastLink.id,
        },
      });
    }

    let vendor = null;
    try {
      vendor = await db.vendors.findById(activeLink.vendor_id);
    } catch (_) {
      vendor = null;
    }

    let chalanNumber = null;
    if (activeLink.send_txn_id) {
      try {
        const txn = await db.vendor_transactions.findById(activeLink.send_txn_id);
        chalanNumber = txn?.txn_number || null;
      } catch (_) {
        chalanNumber = null;
      }
    }

    res.json({
      success: true,
      data: {
        at_vendor: true,
        vendor_name: vendor?.name || 'Specialist Partner',
        vendor_phone: vendor?.mobile || vendor?.phone || '',
        vendor_specialty: vendor?.specialty || '',
        status: activeLink.current_status || 'PENDING',
        sent_date: activeLink.sent_date || activeLink.created_at || null,
        expected_back_date: activeLink.expected_return_date || job.vendor_expected_back_date || null,
        chalan_number: chalanNumber,
        estimated_cost: parseFloat(activeLink.estimated_cost) || 0,
        notes: activeLink.notes || '',
        link_id: activeLink.id,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/jobs/bulk-send-to-vendor
 * Body: { ids: [], vendor_id, estimated_cost?, expected_back_date?, notes? }
 * Returns per-job results so the UI can report partial success.
 */
export const bulkSendJobsToVendor = async (req, res, next) => {
  try {
    const { ids, vendor_id, estimated_cost, expected_back_date, notes } = req.body || {};

    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No job IDs provided.', 400, 'IDS_REQUIRED');
    }
    if (!vendor_id) {
      throw new AppError('Please select a specialist partner.', 400, 'VENDOR_REQUIRED');
    }

    const vendor = await db.vendors.findById(vendor_id);
    if (!vendor) throw new AppError('Selected specialist partner was not found.', 404, 'VENDOR_NOT_FOUND');

    const results = [];

    for (const jobId of ids) {
      try {
        const job = await db.jobs.findById(jobId);
        if (!job) {
          results.push({ job_id: jobId, success: false, reason: 'Job not found' });
          continue;
        }
        if (isJobClosed(job)) {
          results.push({ job_id: jobId, job_number: job.job_number, success: false, reason: 'Job is closed' });
          continue;
        }

        const existingLinks = await db.job_vendor_links.listForJob(job.id);
        if (existingLinks.some(isActiveVendorLink)) {
          results.push({
            job_id: jobId,
            job_number: job.job_number,
            success: false,
            reason: 'Already with a partner',
          });
          continue;
        }

        const device = job.device || {};
        const customer = job.customer || {};

        const linkRecord = await db.job_vendor_links.createForJob({
          repair_job_id: job.id,
          vendor_id: vendor.id,
          brand: device.brand || '',
          model: device.model || '',
          imei: device.imei || device.serial_number || '',
          customer_name: customer.full_name || '',
          repair_problem: job.customer_complaint || '',
          condition: device.cosmetic_condition || '',
          estimated_cost: estimated_cost || 0,
          expected_return_date: expected_back_date || null,
          notes: notes || '',
          created_by: req.user?.full_name || req.user?.email || 'Staff',
        });

        try {
          await db.jobs.update(job.id, {
            vendor_sent_at: new Date().toISOString(),
            ...(expected_back_date ? { vendor_expected_back_date: expected_back_date } : {}),
          });
        } catch (_) {
          /* non-blocking */
        }

        results.push({ job_id: jobId, job_number: job.job_number, success: true, link_id: linkRecord.id });
      } catch (itemErr) {
        results.push({ job_id: jobId, success: false, reason: itemErr.message });
      }
    }

    const sentCount = results.filter((r) => r.success).length;
    const failedCount = results.filter((r) => !r.success).length;

    res.status(failedCount === 0 ? 201 : 207).json({
      success: sentCount > 0,
      message:
        failedCount === 0
          ? `${sentCount} device(s) sent to ${vendor.name || 'specialist partner'}.`
          : `${sentCount} sent, ${failedCount} skipped.`,
      data: { sent_count: sentCount, failed_count: failedCount, results },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/jobs/:id/receive-from-vendor
 * Body: { actual_cost?, payment_status?, notes? }
 * Closes the round-trip: the device comes back from the partner.
 */
export const receiveJobFromVendor = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { actual_cost, payment_status, notes } = req.body || {};

    const job = await db.jobs.findById(id);
    if (!job) throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');

    const links = await db.job_vendor_links.listForJob(job.id);
    const activeLink = links.find(isActiveVendorLink);

    if (!activeLink) {
      throw new AppError('This job is not currently with a specialist partner.', 400, 'NOT_AT_VENDOR');
    }

    const updated = await db.job_vendor_links.receiveBack({
      link_id: activeLink.id,
      actual_cost: actual_cost !== undefined && actual_cost !== null && actual_cost !== '' ? actual_cost : null,
      payment_status: String(payment_status || '').toUpperCase() === 'PAID' ? 'PAID' : 'PENDING',
      notes: notes || '',
      received_by: req.user?.full_name || req.user?.email || 'Staff',
    });

    // Clear the job-level "at vendor" snapshot
    try {
      await db.jobs.update(job.id, { vendor_sent_at: null });
    } catch (_) {
      /* non-blocking */
    }

    res.json({
      success: true,
      message: 'Device received back from specialist partner.',
      data: {
        status: updated.current_status,
        actual_cost: Number(updated.actual_cost) || 0,
        payment_status: updated.payment_status,
        returned_date: updated.returned_date,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/jobs/bulk-receive-from-vendor
 * Body: { ids: [], payment_status?, notes? }
 */
export const bulkReceiveJobsFromVendor = async (req, res, next) => {
  try {
    const { ids, payment_status, notes } = req.body || {};

    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No job IDs provided.', 400, 'IDS_REQUIRED');
    }

    const results = [];

    for (const jobId of ids) {
      try {
        const job = await db.jobs.findById(jobId);
        if (!job) {
          results.push({ job_id: jobId, success: false, reason: 'Job not found' });
          continue;
        }

        const links = await db.job_vendor_links.listForJob(job.id);
        const activeLink = links.find(isActiveVendorLink);
        if (!activeLink) {
          results.push({ job_id: jobId, job_number: job.job_number, success: false, reason: 'Not at a partner' });
          continue;
        }

        await db.job_vendor_links.receiveBack({
          link_id: activeLink.id,
          actual_cost: null,
          payment_status: String(payment_status || '').toUpperCase() === 'PAID' ? 'PAID' : 'PENDING',
          notes: notes || '',
          received_by: req.user?.full_name || req.user?.email || 'Staff',
        });

        try {
          await db.jobs.update(job.id, { vendor_sent_at: null });
        } catch (_) {
          /* non-blocking */
        }

        results.push({ job_id: jobId, job_number: job.job_number, success: true });
      } catch (itemErr) {
        results.push({ job_id: jobId, success: false, reason: itemErr.message });
      }
    }

    const doneCount = results.filter((r) => r.success).length;
    const failedCount = results.filter((r) => !r.success).length;

    res.status(failedCount === 0 ? 200 : 207).json({
      success: doneCount > 0,
      message:
        failedCount === 0 ? `${doneCount} device(s) received back.` : `${doneCount} received, ${failedCount} skipped.`,
      data: { received_count: doneCount, failed_count: failedCount, results },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/jobs/vendor-map?ids=id1,id2,...
 * Lightweight batched feed for the Job List table's "Partner" column.
 * Returns {} when nothing is linked. Never throws for a missing migration.
 */
export const getJobsVendorMap = async (req, res, next) => {
  try {
    const raw = String(req.query.ids || '').trim();
    if (!raw) return res.json({ success: true, data: {} });

    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200);
    if (ids.length === 0) return res.json({ success: true, data: {} });

    let map = {};
    try {
      map = await db.job_vendor_links.mapForJobs(ids);
    } catch (_) {
      map = {};
    }

    res.json({ success: true, data: map });
  } catch (err) {
    next(err);
  }
};

