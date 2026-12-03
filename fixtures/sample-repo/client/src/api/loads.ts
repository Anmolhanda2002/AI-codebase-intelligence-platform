import axios from 'axios';

export interface Load {
  _id: string;
  reference: string;
  status: string;
  origin: string;
  destination: string;
  weightKg: number;
}

export async function fetchLoads(): Promise<Load[]> {
  const res = await axios.get('/api/loads');
  return res.data;
}

export async function createLoad(input: Omit<Load, '_id' | 'status'>): Promise<Load> {
  const res = await axios.post('/api/loads', input);
  return res.data;
}

export async function setLoadStatus(id: string, status: string): Promise<Load> {
  const res = await axios.patch(`/api/loads/${id}/status`, { status });
  return res.data;
}
