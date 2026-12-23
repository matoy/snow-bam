import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ServiceNowConfigSchema, type ServiceNowConfig } from '@snow-bam/shared';
import '../i18n';
import { CmdbSchemaEditor } from './CmdbSchemaEditor';

function Harness() {
  const [snow, setSnow] = useState<ServiceNowConfig>(() => ServiceNowConfigSchema.parse({}));
  return <CmdbSchemaEditor snow={snow} onChange={setSnow} />;
}

describe('CmdbSchemaEditor', () => {
  it('renders default classes and relations, allows adding and resetting', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText(/CMDB Classes/i)).toBeInTheDocument();
    expect(screen.getByText(/CMDB Relations Between Classes/i)).toBeInTheDocument();

    // Default labels and LB Pool -> Component rule with cmdb_ci_cmp_resource and cmdb_ci_lb_service
    expect(
      screen.getByDisplayValue('Business Service (Environment) → Component'),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('LB Pool → Component')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Database server → Database')).toBeInTheDocument();
    expect(screen.getAllByText('cmdb_ci_cmp_resource').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('cmdb_ci_lb_service').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByDisplayValue('5')).toBeInTheDocument();

    // Removed LB Service -> Load Balancer (Hosted on) rule must NOT be present
    expect(screen.queryByDisplayValue(/LB Service → Load Balancer/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Add Class/i }));
    await user.click(screen.getByRole('button', { name: /Add Relation/i }));
    await user.click(screen.getByRole('button', { name: /Reset to Default Schema/i }));

    expect(screen.getByDisplayValue('LB Pool → Component')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Database server → Database')).toBeInTheDocument();
  });
});
