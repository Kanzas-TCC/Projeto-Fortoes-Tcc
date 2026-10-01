import React from "react";

interface CardProps {
  label: string;
  icon: React.ReactNode;
  value: string;
}

const Card = ({ label, icon, value }: CardProps) => {
  return (
    <div className="bg-card rounded-2xl p-5 shadow-sm border border-border flex flex-col justify-between transition-shadow">
      <div className="flex justify-between items-start mb-4">
        <h3 className="text-muted-foreground text-sm font-medium">
          {label}
        </h3>
        <div className="p-2.5 border border-border rounded-xl bg-muted text-muted-foreground">
          {icon}
        </div>
      </div>
      <div>
        <p className="text-2xl font-bold text-foreground">R$ {value}</p>
      </div>
    </div>
  );
};

export default Card;
