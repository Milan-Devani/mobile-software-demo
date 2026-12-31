import React, { useState, useEffect } from 'react';
import { Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { customerService } from '../../services/customerService';
import { Modal } from '../common/Modal';
import { Button, SubmitForm } from '../common/Button';
import {
  isValidPhoneNumber,
  MAX_PHONE_INPUT_LENGTH,
  PHONE_NUMBER_VALIDATION_MESSAGE,
} from '../../utils/phoneValidation';
import { DateOfBirthField, isValidDateOfBirth, DATE_OF_BIRTH_ERROR } from './DateOfBirthField';

export const CustomerEditModal = ({ isOpen, onClose, customer, onSuccess, onSave }) => {
  const [formData, setFormData] = useState({
    full_name: '',
    user_type: 'End User',
    phone: '',
    whatsapp_number: '',
    alternate_phone: '',
    alternate_whatsapp: '',
    email: '',
    address: '',
    city: '',
    state: '',
    postal_code: '',
    notes: '',
    date_of_birth: '',
  });
  const [sameAsPhone, setSameAsPhone] = useState(true);
  const [hasAltPhone, setHasAltPhone] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (customer) {
      const isSame = !customer.whatsapp_number || customer.whatsapp_number === customer.phone;
      setSameAsPhone(isSame);
      setHasAltPhone(Boolean(customer.alternate_phone || customer.alternate_whatsapp));
      setFormData({
        full_name: customer.full_name || '',
        user_type: customer.user_type || 'End User',
        phone: customer.phone || '',
        whatsapp_number: customer.whatsapp_number || customer.phone || '',
        alternate_phone: customer.alternate_phone || '',
        alternate_whatsapp: customer.alternate_whatsapp || '',
        email: customer.email || '',
        address: customer.address || '',
        city: customer.city || '',
        state: customer.state || '',
        postal_code: customer.postal_code || '',
        notes: customer.notes || '',
        date_of_birth: customer.date_of_birth ? String(customer.date_of_birth).slice(0, 10) : '',
      });
    }
  }, [customer]);

  if (!isOpen || !customer) return null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const updated = { ...prev, [name]: value };
      if (name === 'phone' && sameAsPhone) {
        updated.whatsapp_number = value;
      }
      return updated;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.full_name.trim()) {
      toast.error('Customer name is required');
      return;
    }
    const phoneFields = ['phone', 'whatsapp_number', 'alternate_phone', 'alternate_whatsapp'];
    for (const field of phoneFields) {
      const currentValue = String(formData[field] || '');
      const originalValue = String(customer?.[field] || '');
      if (currentValue === originalValue) continue;

      const isRequired = field === 'phone';
      if ((isRequired && !isValidPhoneNumber(currentValue)) ||
          (!isRequired && currentValue.trim() && !isValidPhoneNumber(currentValue))) {
        toast.error(PHONE_NUMBER_VALIDATION_MESSAGE);
        return;
      }
    }
    if (!formData.email.trim()) {
      toast.error('Email address (Mail ID) is required');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email.trim())) {
      toast.error('Please enter a valid email address');
      return;
    }
    if (!sameAsPhone && (!formData.whatsapp_number || !formData.whatsapp_number.trim())) {
      toast.error('Please enter a WhatsApp number or check "WhatsApp number is same as Phone number"');
      return;
    }
    if (!isValidDateOfBirth(formData.date_of_birth)) {
      toast.error(DATE_OF_BIRTH_ERROR);
      return;
    }

    try {
      setIsSubmitting(true);
      const payload = {
        ...formData,
        date_of_birth: formData.date_of_birth || null,
        whatsapp_number: sameAsPhone ? formData.phone : (formData.whatsapp_number || formData.phone),
        alternate_phone: hasAltPhone ? (formData.alternate_phone || '') : '',
        alternate_whatsapp: hasAltPhone ? (formData.alternate_whatsapp || '') : '',
      };
      const updated = await customerService.updateCustomer(customer.id, payload);
      toast.success(`Customer "${formData.full_name}" updated successfully!`);
      if (onSuccess) onSuccess(updated);
      if (onSave) onSave(updated);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to update customer');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Customer Profile"
      subtitle={`Update contact details & alternate numbers for ${customer.customer_code || 'customer'}`}
      maxWidth="max-w-2xl"
    >
      <SubmitForm onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
            Full Name *
          </label>
          <input
            type="text"
            name="full_name"
            required
            value={formData.full_name}
            onChange={handleChange}
            className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
          />
        </div>

        {/* Contact Numbers */}
        <div className="p-3.5 bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-xl space-y-3">
          <span className="text-xs font-bold text-[var(--spatial-text-title)] block">Contact & WhatsApp Information</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Primary Phone *
              </label>
              <input
                type="tel"
                name="phone"
                required
                maxLength={MAX_PHONE_INPUT_LENGTH}
                placeholder="Primary phone number"
                value={formData.phone}
                onChange={handleChange}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
              <label className="flex items-center gap-2 mt-2 cursor-pointer text-xs text-[var(--spatial-text-body)] select-none">
                <input
                  type="checkbox"
                  checked={sameAsPhone}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setSameAsPhone(checked);
                    if (checked) {
                      setFormData((prev) => ({ ...prev, whatsapp_number: prev.phone }));
                    }
                  }}
                  className="w-4 h-4 text-apple-blue rounded accent-apple-blue"
                />
                <span className="font-medium">WhatsApp number is same as Phone number</span>
              </label>
            </div>

            {!sameAsPhone && (
              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  WhatsApp Number *
                </label>
                <input
                  type="tel"
                  name="whatsapp_number"
                  required={!sameAsPhone}
                  maxLength={MAX_PHONE_INPUT_LENGTH}
                  placeholder="Enter separate WhatsApp number"
                  value={formData.whatsapp_number}
                  onChange={handleChange}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>
            )}

          {/* Checkbox for Alternate Phone Number */}
          <div className="pt-0.5 sm:col-span-2">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-title)] select-none font-medium">
              <input
                type="checkbox"
                checked={hasAltPhone}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setHasAltPhone(checked);
                  if (!checked) {
                    setFormData((prev) => ({ ...prev, alternate_phone: '', alternate_whatsapp: '' }));
                  }
                }}
                className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
              />
              <span>Add Alternate Phone Number (In-Repair Contact)</span>
            </label>
          </div>

          {hasAltPhone && (
            <>
              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Alternate Phone
                </label>
                <input
                  type="tel"
                  name="alternate_phone"
                  maxLength={MAX_PHONE_INPUT_LENGTH}
                  placeholder="Family / Office phone"
                  value={formData.alternate_phone}
                  onChange={handleChange}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase mb-1">
                  Alternate WhatsApp (In-Repair)
                </label>
                <input
                  type="tel"
                  name="alternate_whatsapp"
                  maxLength={MAX_PHONE_INPUT_LENGTH}
                  placeholder="Where to send repair updates"
                  value={formData.alternate_whatsapp}
                  onChange={handleChange}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono border-emerald-500/30"
                />
              </div>
            </>
          )}
          </div>
        </div>

        {/* Email & Address */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Email Address (Mail ID) *
            </label>
            <input
              type="email"
              name="email"
              required
              placeholder="customer@example.com"
              value={formData.email}
              onChange={handleChange}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          {/* Date of Birth (for birthday wishes) */}
          <div className="sm:col-span-2">
            <DateOfBirthField
              value={formData.date_of_birth}
              onChange={(value) => setFormData((prev) => ({ ...prev, date_of_birth: value }))}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Street Address
            </label>
            <input
              type="text"
              name="address"
              placeholder="Building, street, landmark"
              value={formData.address}
              onChange={handleChange}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--spatial-text-muted)] mb-1">
              City
            </label>
            <input
              type="text"
              name="city"
              value={formData.city}
              onChange={handleChange}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--spatial-text-muted)] mb-1">
              Postal Code / PIN
            </label>
            <input
              type="text"
              name="postal_code"
              value={formData.postal_code}
              onChange={handleChange}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
            Customer Remarks / Internal Notes
          </label>
          <textarea
            name="notes"
            rows="2"
            value={formData.notes}
            onChange={handleChange}
            placeholder="Special customer preferences, corporate account details, etc."
            className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--spatial-border)]">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button loadingText="Saving…" type="submit" size="sm" icon={Save} loading={isSubmitting}>
            Save Changes
          </Button>
        </div>
      </SubmitForm>
    </Modal>
  );
};
export default CustomerEditModal;
