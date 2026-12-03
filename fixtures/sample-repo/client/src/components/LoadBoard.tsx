import React, { useEffect, useState } from 'react';
import _ from 'lodash';
import { fetchLoads, setLoadStatus, Load } from '../api/loads';

export function LoadBoard() {
  const [loads, setLoads] = useState<Load[]>([]);

  useEffect(() => {
    fetchLoads().then(setLoads);
    const timer = setInterval(() => fetchLoads().then(setLoads), 5000);
  }, []);

  const markDelivered = async (id: string) => {
    const updated = await setLoadStatus(id, 'delivered');
    setLoads(loads.map((l) => (l._id === id ? updated : l)));
  };

  const grouped = _.groupBy(loads, 'status');

  return (
    <div>
      {Object.entries(grouped).map(([status, items]) => (
        <section key={status}>
          <h2>{status}</h2>
          {items.map((l) => (
            <div key={l._id} onClick={() => markDelivered(l._id)}>
              <span dangerouslySetInnerHTML={{ __html: l.reference }} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
