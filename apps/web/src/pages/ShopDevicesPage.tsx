import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type ApiError } from '../api';
import { showTime } from '../format';
import { useBranches } from '../parts/Branches';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { ShowOnce } from '../parts/ShowOnce';
import { ConnectNav } from '../parts/Tabs';
import { useSession } from '../session';

interface ShopDevice {
  id: string;
  name: string;
  branchName: string;
  numberPrefix: string;
  isConnected: boolean;
  codeExpiresAt: string;
  lastCounter: string | null;
  lastSeenAt: string | null;
  stoppedAt: string | null;
  problem: string | null;
}
const DAY_MS = 24 * 3_600_000;

export function ShopDevicesPage() {
  const { country } = useSession();
  const queries = useQueryClient();
  const [isAdding, setIsAdding] = useState(false);
  const { data } = useQuery({
    queryKey: ['shop-devices'],
    queryFn: () => api.get<ShopDevice[]>('/shop-devices'),
    refetchInterval: 5_000,
  });
  const stop = useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.post(`/shop-devices/${id}/stop`),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['shop-devices'] }),
  });
  if (country !== 'SA')
    return (
      <>
        <ConnectNav />
        <h1>Shop computers</h1>
        <p>
          A UAE invoice always goes through a provider, so there is no way to issue one without internet. Only
          Saudi companies have shop computers.
        </p>
      </>
    );
  return (
    <>
      <ConnectNav />
      <div className="title-row">
        <h1>Shop computers</h1>
        <button className="primary" onClick={() => setIsAdding(true)}>
          Add a shop computer
        </button>
      </div>
      <p>
        A shop computer sells to consumers without internet. It signs each invoice itself and sends them in
        order when it is online again. The authority wants them within 24 hours.
      </p>
      <FormError error={stop.error} />
      {data?.length === 0 ? (
        <p className="empty-list">No shop computers yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Numbers</th>
                <th>Last online</th>
                <th>State</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((device) => (
                <tr key={device.id}>
                  <td>
                    <bdi>{device.name}</bdi>
                    <div className="second">{device.branchName}</div>
                  </td>
                  <td>
                    {device.numberPrefix}000001
                    {Number(device.lastCounter) > 1 && (
                      <div className="second">
                        up to {device.numberPrefix}
                        {device.lastCounter!.padStart(6, '0')}
                      </div>
                    )}
                  </td>
                  <td className="nowrap">{device.lastSeenAt ? showTime(device.lastSeenAt) : 'Never'}</td>
                  <td className="long">
                    <State device={device} />
                  </td>
                  <td>
                    {!device.stoppedAt && (
                      <button onClick={() => stop.mutate(device.id)}>Stop this computer</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isAdding && <DeviceDialog onClose={() => setIsAdding(false)} />}
    </>
  );
}

function State({ device }: { device: ShopDevice }) {
  if (device.problem)
    return (
      <>
        <span className="status bad">Invoices are waiting</span>
        <div className="second">{device.problem}</div>
      </>
    );
  if (device.stoppedAt)
    return (
      <>
        <span className="status plain">Stopped</span>
        <div className="second">Sales from before {showTime(device.stoppedAt)} still come in.</div>
      </>
    );
  if (!device.isConnected)
    return Date.parse(device.codeExpiresAt) > Date.now() ? (
      <span className="status wait">Waits for its code</span>
    ) : (
      <span className="status plain">The code is too old</span>
    );
  if (Date.now() - Date.parse(device.lastSeenAt!) > DAY_MS)
    return (
      <>
        <span className="status bad">Offline for a day</span>
        <div className="second">If it sold something, its invoices are late. Bring it online.</div>
      </>
    );
  return <span className="status good">Connected</span>;
}

function DeviceDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const branches = useBranches().data ?? [];
  const add = useMutation<{ code: string }, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/shop-devices', values),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['shop-devices'] }),
  });
  if (add.data)
    return (
      <EditDialog title="Type this code on the shop computer" onClose={onClose}>
        <p>
          Open <strong>{window.location.origin}/shop/</strong> on that computer and type the code. It works
          for 15 minutes and one time.
        </p>
        <ShowOnce label="Code" value={add.data.code} onClose={onClose} />
      </EditDialog>
    );
  return (
    <EditDialog title="Add a shop computer" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate(readForm(event.currentTarget));
        }}
      >
        <FormError error={add.error} />
        <TextField
          name="name"
          label="Name"
          required
          maxLength={60}
          error={add.error}
          hint="For example Front counter"
        />
        {branches.length > 1 && (
          <SelectField
            name="branchId"
            label="Branch"
            options={branches.map((branch) => ({ code: branch.id, label: branch.name }))}
          />
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={add.isPending}>
            Get a code
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
