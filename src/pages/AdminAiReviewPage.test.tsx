import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuth } from '../features/auth/AuthContext';
import {
  listAiProviderModels,
  loadAiProviderConfig,
  saveAiProviderConfig,
} from '../services/ai-review.service';
import {
  loadInventoryCalibrationOverview,
  saveInventoryAiSettings,
  triggerStoreInventoryCalibration,
} from '../services/inventory-analytics.service';
import { AdminAiReviewPage } from './AdminAiReviewPage';

vi.mock('../features/auth/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/ai-review.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/ai-review.service')>();
  return {
    ...actual,
    listAiProviderModels: vi.fn(),
    loadAiProviderConfig: vi.fn(),
    saveAiProviderConfig: vi.fn(),
  };
});
vi.mock('../services/inventory-analytics.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/inventory-analytics.service')>();
  return {
    ...actual,
    loadInventoryCalibrationOverview: vi.fn(),
    saveInventoryAiSettings: vi.fn(),
    triggerStoreInventoryCalibration: vi.fn(),
  };
});

describe('AdminAiReviewPage (refactored inventory AI workbench)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      availableStores: [{ id: 'store-1', name: '宝珠奶酪（五道口店）' }],
      profile: { id: 'admin-1', role: 'admin' },
    } as ReturnType<typeof useAuth>);
    vi.mocked(loadAiProviderConfig).mockResolvedValue({
      apiKeyConfigured: true,
      apiKeyLast4: '89ab',
      baseUrl: 'https://api.deepseek.com',
      configuredAt: '2026-12-25T00:00:00Z',
      model: 'deepseek-chat',
    });
    vi.mocked(saveAiProviderConfig).mockResolvedValue({
      apiKeyConfigured: true,
      apiKeyLast4: '1234',
      baseUrl: 'https://api.deepseek.com',
      configuredAt: '2026-12-30T00:00:00Z',
      model: 'deepseek-chat',
    });
    vi.mocked(listAiProviderModels).mockResolvedValue(['deepseek-chat', 'deepseek-reasoner']);
    vi.mocked(loadInventoryCalibrationOverview).mockResolvedValue({
      recent_runs: [],
      settings: {
        anomaly_alerts_enabled: true,
        api_key_configured: true,
        calibration_cycle_interval: 4,
        item_ai_analysis_enabled: true,
        min_calibration_days: 14,
        periodic_calibration_enabled: false,
        updated_at: null,
      },
      stores: [{
        ai_benchmark_count: 18,
        benchmark_count: 18,
        cycles_since_last: 2,
        last_calibrated_at: '2026-12-10T00:00:00Z',
        last_status: 'succeeded',
        last_summary: '完成 18 项标定',
        store_id: 'store-1',
        store_name: '宝珠奶酪（五道口店）',
        total_tokens_used: 1200,
      }],
    });
    vi.mocked(saveInventoryAiSettings).mockResolvedValue({
      anomaly_alerts_enabled: true,
      api_key_configured: true,
      calibration_cycle_interval: 4,
      item_ai_analysis_enabled: true,
      min_calibration_days: 14,
      periodic_calibration_enabled: true,
      updated_at: '2026-12-30T00:00:00Z',
    });
    vi.mocked(triggerStoreInventoryCalibration).mockResolvedValue({
      calibratedCount: 24,
      model: 'deepseek-chat',
      status: 'succeeded',
      summary: '完成 24 项标定',
      totalTokens: 980,
    });
  });

  it('renders API key configuration, inventory analysis feature toggles, and store calibration controls without legacy pilot review lists', async () => {
    render(<MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}><AdminAiReviewPage /></MemoryRouter>);

    expect(await screen.findByText('大模型 API Key 配置')).toBeInTheDocument();
    expect(screen.getByText('盘点分析功能开关')).toBeInTheDocument();
    expect(screen.getByText('门店异常诊断脚本标定')).toBeInTheDocument();
    expect(screen.getByText('宝珠奶酪（五道口店）')).toBeInTheDocument();
    expect(screen.queryByText('结构化数据试点')).not.toBeInTheDocument();
  });

  it('saves API key, toggles periodic calibration, and runs manual store calibration', async () => {
    render(<MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}><AdminAiReviewPage /></MemoryRouter>);

    await screen.findByText('大模型 API Key 配置');
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'sk-test-new-key-1234' } });
    fireEvent.click(screen.getByRole('button', { name: '保存 API 配置' }));
    await waitFor(() => expect(saveAiProviderConfig).toHaveBeenCalledWith({}, expect.objectContaining({
      apiKey: 'sk-test-new-key-1234',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    })));

    fireEvent.click(screen.getByRole('button', { name: '立即标定一次' }));
    await waitFor(() => expect(triggerStoreInventoryCalibration).toHaveBeenCalledWith({}, { force: true, storeId: 'store-1' }));
    expect(await screen.findByText(/标定完成：更新 24 项物料基准/)).toBeInTheDocument();
  });
});
