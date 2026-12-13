export interface Employee {
  id:string;branchId:string;name:string;phone:string;position:string;monthlySalary:number;active:boolean;createdAt:string;updatedAt:string;
}
export interface Attendance {
  id:string;branchId:string;employeeId:string;date:string;status:'present'|'absent'|'leave';checkIn:string|null;checkOut:string|null;note:string;updatedAt:string;createdBy:string;
}
export interface StaffTransaction {
  id:string;branchId:string;employeeId:string;account:'advance'|'loan';direction:'issued'|'repaid';amount:number;method:'cash'|'card'|'qr'|'payroll';reference:string;note:string;payrollId:string|null;createdAt:string;createdBy:string;
}
export interface Payroll {
  id:string;branchId:string;employeeId:string;employeeName:string;period:string;baseSalary:number;bonus:number;otherDeduction:number;advanceDeduction:number;loanDeduction:number;gross:number;net:number;method:'cash'|'card'|'qr';reference:string;note:string;createdAt:string;createdBy:string;
  initialPayment?:number;
}
export interface PayrollPayment {
  id:string;branchId:string;payrollId:string;amount:number;method:Payroll['method'];reference:string;note:string;createdAt:string;createdBy:string;
}
export const payrollPaymentPath = /^\/hr\/payroll\/([^/]+)\/payments$/;

export function payrollPaid(payroll:Payroll,payments:PayrollPayment[]):number {
  return payments.reduce((sum,row)=>row.payrollId===payroll.id&&row.branchId===payroll.branchId?sum+row.amount:sum,payroll.initialPayment??payroll.net);
}

export function payrollPaymentHistory(payroll:Payroll,payments:PayrollPayment[]):PayrollPayment[] {
  const history=payments.filter(row=>row.payrollId===payroll.id&&row.branchId===payroll.branchId);
  const amount=payroll.initialPayment??payroll.net;
  if(amount>0)history.push({id:payroll.id,payrollId:payroll.id,branchId:payroll.branchId,amount,method:payroll.method,reference:payroll.reference,note:payroll.note,createdAt:payroll.createdAt,createdBy:payroll.createdBy});
  return history.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
}

export function staffBalance(entries:StaffTransaction[],employeeId:string,account:'advance'|'loan'):number {
  return entries.filter(row=>row.employeeId===employeeId&&row.account===account).reduce((sum,row)=>sum+(row.direction==='issued'?row.amount:-row.amount),0);
}
const date=(timestamp:string)=>new Date(timestamp).toLocaleDateString('en-CA',{timeZone:'Asia/Colombo'});

export function payrollPaymentCashflows(payroll:Payroll[],payments:PayrollPayment[]){
  return payroll.flatMap(salary=>payrollPaymentHistory(salary,payments).map(row=>({date:date(row.createdAt),timestamp:row.createdAt,type:'salary-payment',reference:row.reference||row.id,description:`Salary: ${salary.employeeName} / ${salary.period}`,method:row.method,income:0,expense:row.amount})));
}

export function staffCashflows(entries:StaffTransaction[],payroll:Payroll[],employees:Employee[],payments:PayrollPayment[]=[]){
  return [...entries.filter(row=>row.method!=='payroll').map(row=>({date:date(row.createdAt),timestamp:row.createdAt,type:`staff-${row.account}-${row.direction}`,reference:row.reference||row.id,description:`${employees.find(person=>person.id===row.employeeId)?.name??row.employeeId}: ${row.account} ${row.direction}`,method:row.method,income:row.direction==='repaid'?row.amount:0,expense:row.direction==='issued'?row.amount:0})),...payrollPaymentCashflows(payroll,payments)];
}
