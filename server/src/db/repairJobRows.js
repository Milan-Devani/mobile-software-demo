import { v4 as uuidv4 } from 'uuid';

export function repairJobRows({ jobData, userId, shop, jobNumber, approvalToken = uuidv4() }) {
  const newJob = {
    id: uuidv4(),
    job_number: jobNumber,
    shop_id: shop.id || 'a0000000-0000-0000-0000-000000000001',
    customer_id: jobData.customer_id,
    device_id: jobData.device_id,
    assigned_technician_id: jobData.assigned_technician_id || null,
    created_by_user_id: userId,
    status: 'RECEIVED',
    priority: jobData.priority || 'NORMAL',
    service_type: jobData.service_type || 'Pending',
    customer_complaint: jobData.customer_complaint,
    device_condition: jobData.device_condition || {},
    accessories_received: jobData.accessories_received || [],
    subtotal: 0.0,
    discount: 0.0,
    discount_type: 'AMOUNT',
    discount_value: 0.0,
    tax_rate: 8.25,
    tax_amount: 0.0,
    total_amount: 0.0,
    paid_amount: 0.0,
    balance_due: 0.0,
    payment_status: 'UNPAID',
    is_warranty_claim: false,
    reopen_count: 0,
    customer_tested_device: false,
    customer_acceptance_confirmed: false,
    customer_signature: null,
    delivery_notes: null,
    delivered_at: null,
    delivered_by_user_id: null,
    approval_token: approvalToken,
    approval_status: 'PENDING',
    approval_decision_at: null,
    rejection_reason: null,
    warranty_days: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Create initial timeline event
  const history = {
    id: uuidv4(),
    job_id: newJob.id,
    from_status: null,
    to_status: 'RECEIVED',
    action_title: 'Device Received & Job Sheet Created',
    notes: `Device accepted into shop service. Assigned Job #${jobNumber}. Customer complaint: "${jobData.customer_complaint}".`,
    performed_by_user_id: userId,
    created_at: new Date().toISOString(),
  };

  // Initialize standard quality test checklist for this job
  const standardTests = [
    { key: 'power_on', label: 'Device Powers On' },
    { key: 'display', label: 'Display & Color Quality' },
    { key: 'touch', label: 'Touchscreen Responsiveness' },
    { key: 'charging', label: 'Charging Port & Current Draw' },
    { key: 'camera_rear', label: 'Rear Main Camera & Focus' },
    { key: 'camera_front', label: 'Front Camera' },
    { key: 'speaker_loud', label: 'Loudspeaker / Media Audio' },
    { key: 'speaker_ear', label: 'Earpiece Speaker' },
    { key: 'microphone', label: 'Microphone & Noise Cancelling' },
    { key: 'wifi', label: 'Wi-Fi Connection & Signal' },
    { key: 'bluetooth', label: 'Bluetooth Pairing' },
    { key: 'sim_network', label: 'SIM Card & Cellular Network' },
    { key: 'biometrics', label: 'Fingerprint / Face ID' },
    { key: 'buttons', label: 'Physical Buttons (Power/Volume)' },
    { key: 'battery_health', label: 'Battery Health & Charge Hold' },
    { key: 'sensors', label: 'Proximity Sensor & Accelerometer' },
  ];

  const tests = standardTests.map((t) => ({
    id: uuidv4(),
    job_id: newJob.id,
    test_key: t.key,
    test_label: t.label,
    result: 'NOT_TESTED',
    notes: '',
    tested_by_user_id: null,
    tested_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));
  return { newJob, history, tests };
}
